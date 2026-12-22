import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { NimiAIConfigSnapshot, NimiImageCapabilityProfile } from '@nimiplatform/sdk/ai';
import {
  createNimiLocalAppRuntimeScenarioJobClient,
  type NimiLocalAppImageGenerateSpec,
  type NimiLocalAppScenarioJobSpec,
} from '@nimiplatform/sdk/app';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import {
  observeRuntimeImageGenerate,
  observeRuntimeVideoGenerate,
  observeRuntimeMusicGeneration,
  observeRuntimeSpeechSynthesize,
  observeRuntimeSpeechTranscribe,
} from '@nimiplatform/kit/features/generation/runtime';

type Source = { mime: string; data: string };
export type MediaRequest = {
  kind: 'image' | 'video' | 'music' | 'speech' | 'transcription';
  prompt: string;
  images?: Source[];
  negativePrompt?: string;
  aspectRatio?: string;
  size?: string;
  quality?: string;
  style?: string;
  outputFormat?: string;
  seconds?: number;
  lyrics?: string;
  instrumental?: boolean;
  voice?: string;
  language?: string;
  audio?: Source;
};

type ImageOutputFormat = Exclude<NonNullable<NimiLocalAppImageGenerateSpec['outputFormat']>, ''>;
const IMAGE_OUTPUT_FORMATS = new Set<ImageOutputFormat>(['png', 'jpeg', 'webp', 'gif', 'svg']);
const PIXEL_SIZE_RE = /^(\d+)x(\d+)$/i;
const ASPECT_RATIO_RE = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/;
const TARGET_IMAGE_AREA = 1024 * 1024;

type ResolvedImageCapability = {
  imageCaps: NimiImageCapabilityProfile | null;
  isLocal: boolean;
  isExternal: boolean;
};

function resolveImageCapability(snapshot: NimiAIConfigSnapshot | null | undefined): ResolvedImageCapability {
  const selection =
    snapshot?.effectiveSelections?.find((s) => s.capabilityContract === 'image.generate')
    ?? snapshot?.effectiveSelections?.[0];
  if (!selection) return { imageCaps: null, isLocal: false, isExternal: false };
  const profile =
    selection.capabilityProfile
    ?? (selection.resource?.oneofKind === 'local'
      ? selection.resource.local.capabilityProfile
      : selection.resource?.oneofKind === 'cloud'
        ? selection.resource.cloud.target.capabilityProfile
        : selection.resource?.oneofKind === 'external'
          ? selection.resource.external.target.capabilityProfile
          : undefined);
  return {
    imageCaps: profile?.detail?.oneofKind === 'image' ? profile.detail.image : null,
    isLocal: selection.resource?.oneofKind === 'local',
    isExternal: selection.resource?.oneofKind === 'external',
  };
}

function parsePixelSize(value: string): { width: number; height: number } | null {
  const match = PIXEL_SIZE_RE.exec(value.trim());
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

function isLocalPixelSize(value: string): boolean {
  const parsed = parsePixelSize(value);
  return (
    parsed !== null
    && parsed.width >= 64
    && parsed.width <= 4096
    && parsed.width % 8 === 0
    && parsed.height >= 64
    && parsed.height <= 4096
    && parsed.height % 8 === 0
  );
}

function parseAspectRatio(value: string): number | null {
  const match = ASPECT_RATIO_RE.exec(value.trim());
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? width / height
    : null;
}

function pickClosestPixelSize(supportedSizes: readonly string[], targetRatio: number): string {
  let best = '';
  let bestRatioDiff = Number.POSITIVE_INFINITY;
  let bestAreaDiff = Number.POSITIVE_INFINITY;
  for (const entry of supportedSizes) {
    const parsed = parsePixelSize(entry);
    if (!parsed) continue;
    const ratioDiff = Math.abs(Math.log((parsed.width / parsed.height) / targetRatio));
    const areaDiff = Math.abs(parsed.width * parsed.height - TARGET_IMAGE_AREA);
    if (
      ratioDiff < bestRatioDiff - 1e-6
      || (Math.abs(ratioDiff - bestRatioDiff) <= 1e-6 && areaDiff < bestAreaDiff)
    ) {
      best = `${parsed.width}x${parsed.height}`;
      bestRatioDiff = ratioDiff;
      bestAreaDiff = areaDiff;
    }
  }
  return best;
}

function aspectToAlignedSize(targetRatio: number): string {
  const align64 = (px: number) => Math.max(64, Math.min(4096, Math.round(px / 64) * 64));
  const width = align64(Math.sqrt(TARGET_IMAGE_AREA * targetRatio));
  const height = align64(Math.sqrt(TARGET_IMAGE_AREA / targetRatio));
  return `${width}x${height}`;
}

function normalizeImageOutputFormat(value: string | undefined): ImageOutputFormat | '' {
  const lower = (value ?? '').trim().toLowerCase();
  if (!lower) return '';
  const canonical = lower === 'jpg' ? 'jpeg' : lower;
  return IMAGE_OUTPUT_FORMATS.has(canonical as ImageOutputFormat) ? (canonical as ImageOutputFormat) : '';
}

function resolveRequestedSize(
  requestedSize: string,
  supportedSizes: readonly string[],
  isLocal: boolean,
  isExternal: boolean,
): string {
  if (!requestedSize) return '';
  if (supportedSizes.length > 0) {
    const exact = supportedSizes.find((entry) => entry.toLowerCase() === requestedSize.toLowerCase());
    if (exact) return exact;
    const parsed = parsePixelSize(requestedSize);
    return parsed ? pickClosestPixelSize(supportedSizes, parsed.width / parsed.height) : '';
  }
  if (isLocal || isExternal) {
    const parsed = parsePixelSize(requestedSize);
    return parsed && isLocalPixelSize(requestedSize) ? `${parsed.width}x${parsed.height}` : '';
  }
  return requestedSize;
}

async function buildImageGenerateSpec(
  services: NimiElectronAppBusinessServices,
  media: MediaRequest,
  refs: readonly string[],
  signal: AbortSignal,
): Promise<NimiLocalAppImageGenerateSpec> {
  const requestedSize = (media.size ?? '').trim();
  const requestedAspect = (media.aspectRatio ?? '').trim();
  const requestedQuality = (media.quality ?? '').trim();
  const requestedStyle = (media.style ?? '').trim();
  const requestedNegativePrompt = (media.negativePrompt ?? '').trim();
  const requestedOutputFormat = normalizeImageOutputFormat(media.outputFormat);
  const hasOptions = Boolean(
    requestedSize
    || requestedAspect
    || requestedQuality
    || requestedStyle
    || requestedNegativePrompt
    || requestedOutputFormat,
  );

  let capability: ResolvedImageCapability = { imageCaps: null, isLocal: false, isExternal: false };
  if (hasOptions && typeof services.aiConfig?.get === 'function') {
    try {
      capability = resolveImageCapability(await services.aiConfig.get({ slotId: 'image' }));
    } catch {
      // Best-effort profile lookup; fall back to conservative option negotiation.
    }
    signal.throwIfAborted();
  }

  const { imageCaps, isLocal, isExternal } = capability;
  const supportedAspectRatios = (imageCaps?.supportedAspectRatios ?? [])
    .map((entry) => entry.trim())
    .filter(Boolean);
  const supportedSizes = (imageCaps?.supportedSizes ?? [])
    .map((entry) => entry.trim())
    .filter(Boolean);

  let size = resolveRequestedSize(requestedSize, supportedSizes, isLocal, isExternal);
  let aspectRatio = '';
  if (requestedAspect) {
    if (supportedAspectRatios.includes(requestedAspect)) {
      aspectRatio = requestedAspect;
    } else if (!size) {
      const ratio = parseAspectRatio(requestedAspect);
      if (ratio !== null) {
        const closest = pickClosestPixelSize(supportedSizes, ratio);
        if (closest) {
          size = closest;
        } else if (supportedSizes.length === 0 || isLocal) {
          size = aspectToAlignedSize(ratio);
        }
      }
    }
  }

  const disallowQualityStyle = isLocal || isExternal;
  const quality = disallowQualityStyle ? '' : requestedQuality;
  const style = disallowQualityStyle ? '' : requestedStyle;
  const negativePrompt = imageCaps?.supportsNegativePrompt === false ? '' : requestedNegativePrompt;

  let outputFormat: ImageOutputFormat | undefined;
  if (requestedOutputFormat) {
    const supportedFormats = (imageCaps?.supportedOutputFormats ?? [])
      .map((entry) => normalizeImageOutputFormat(entry))
      .filter((entry): entry is ImageOutputFormat => Boolean(entry));
    if (supportedFormats.length > 0) {
      if (supportedFormats.includes(requestedOutputFormat)) outputFormat = requestedOutputFormat;
    } else if (!isLocal || requestedOutputFormat === 'png') {
      outputFormat = requestedOutputFormat;
    }
  }

  return {
    type: 'image-generate',
    prompt: media.prompt,
    negativePrompt,
    size,
    aspectRatio,
    quality,
    style,
    ...(outputFormat ? { outputFormat } : {}),
    ...(refs.length
      ? {
          inputs: refs.map((artifactId) => ({
            role: 'reference' as const,
            mediaKind: 'image' as const,
            ref: { artifactId },
          })),
        }
      : {}),
  };
}

const MEDIA_SLOT_ID: Record<MediaRequest['kind'], string> = {
  image: 'image',
  video: 'video',
  music: 'music',
  speech: 'speech',
  transcription: 'transcribe',
};

export async function generateMedia(
  services: NimiElectronAppBusinessServices,
  media: MediaRequest,
  directory: string,
  signal: AbortSignal,
) {
  const refs: string[] = [];
  for (const image of media.images ?? []) {
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(image.mime))
      throw new Error('Unsupported reference image');
    signal.throwIfAborted();
    const result = await services.ai.artifacts.uploadStream({
      body: Buffer.from(image.data, 'base64'),
      mimeType: image.mime as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif',
      signal,
    });
    refs.push(result.artifactId);
  }
  let spec: NimiLocalAppScenarioJobSpec;
  switch (media.kind) {
    case 'image':
      spec = await buildImageGenerateSpec(services, media, refs, signal);
      break;
    case 'video':
      spec = {
        type: 'video-generate',
        prompt: media.prompt,
        negativePrompt: '',
        mode: refs.length === 0 ? 't2v' : refs.length === 1 ? 'i2v-first-frame' : 'i2v-reference',
        inputs: refs.map((artifactId) => ({
          role: refs.length === 1 ? ('first_frame' as const) : ('reference' as const),
          mediaKind: 'image' as const,
          ref: { artifactId },
        })),
        options: {
          resolution: media.size ?? '',
          ratio: media.aspectRatio ?? '',
          ...(media.seconds !== undefined ? { durationSeconds: media.seconds } : {}),
        },
      };
      break;
    case 'music':
      spec = {
        type: 'music-generate',
        prompt: media.prompt,
        lyrics: media.lyrics ?? '',
        ...(media.seconds !== undefined && { durationSeconds: media.seconds }),
        ...(media.instrumental !== undefined && { instrumental: media.instrumental }),
      };
      break;
    case 'speech':
      spec = {
        type: 'speech-synthesize',
        text: media.prompt,
        language: media.language ?? '',
        audioFormat: '',
        emotion: '',
        voiceRef: media.voice ? { type: 'preset', id: media.voice } : null,
        timingMode: 'none',
        voiceRenderHints: null,
      };
      break;
    case 'transcription': {
      if (!media.audio) throw new Error('Missing recording');
      const mimeType = ['audio/wav', 'audio/mpeg', 'audio/flac'].includes(media.audio.mime)
        ? (media.audio.mime as 'audio/wav' | 'audio/mpeg' | 'audio/flac')
        : 'audio/wav';
      signal.throwIfAborted();
      const uploadedAudio = await services.ai.artifacts.uploadStream({
        body: Buffer.from(media.audio.data, 'base64'),
        mimeType,
        signal,
      });
      spec = {
        type: 'speech-transcribe',
        mimeType: uploadedAudio.mimeType,
        language: media.language ?? '',
        prompt: '',
        responseFormat: '',
        inputs: [{ role: 'source', mediaKind: 'audio', ref: { artifactId: uploadedAudio.artifactId } }],
      };
      break;
    }
    default:
      throw new Error('Unknown DeerFlow media action');
  }
  signal.throwIfAborted();
  const slotId = MEDIA_SLOT_ID[media.kind];
  const { job } = await services.ai.scenarioJobs.submit(spec, { selection: { slotId } });
  const observation = {
    runtime: { ai: createNimiLocalAppRuntimeScenarioJobClient(services.ai, { selection: { slotId } }) },
    jobId: job.jobId,
    signal,
    cancelSignal: signal,
    abortReason: 'DeerFlow task canceled',
  };
  if (media.kind === 'transcription') {
    const result = await observeRuntimeSpeechTranscribe(observation);
    if (!result.ok) throw result.error;
    signal.throwIfAborted();
    return { text: result.output.text };
  }
  const observe =
    media.kind === 'image'
      ? observeRuntimeImageGenerate
      : media.kind === 'video'
        ? observeRuntimeVideoGenerate
        : media.kind === 'music'
          ? observeRuntimeMusicGeneration
          : observeRuntimeSpeechSynthesize;
  const result = await observe(observation);
  if (!result.ok) throw result.error;
  if (!result.output.artifacts?.length) throw new Error('Nimi completed without a media artifact');
  const files: Array<{ filename: string; mime: string }> = [];
  try {
    for (const artifact of result.output.artifacts) {
      signal.throwIfAborted();
      if (!artifact.artifactId) throw new Error('Nimi returned an artifact without a readable ID');
      const output = await services.ai.artifacts.read(artifact.artifactId);
      signal.throwIfAborted();
      const filename = randomUUID();
      await writeFile(path.join(directory, filename), output.bytes, { flag: 'wx', mode: 0o600 });
      files.push({ filename, mime: output.mimeType });
      signal.throwIfAborted();
    }
    return { files };
  } catch (error) {
    await Promise.all(
      files.map((file) => rm(path.join(directory, file.filename), { force: true }).catch(() => undefined)),
    );
    throw error;
  }
}

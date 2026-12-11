import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  createNimiLocalAppRuntimeScenarioJobClient,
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
  aspectRatio?: string;
  size?: string;
  seconds?: number;
  lyrics?: string;
  instrumental?: boolean;
  voice?: string;
  language?: string;
  audio?: Source;
};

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
      spec = {
        type: 'image-generate',
        prompt: media.prompt,
        negativePrompt: '',
        size: media.size ?? '',
        aspectRatio: media.aspectRatio ?? '',
        quality: '',
        style: '',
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
        responseFormat: 'text',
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
  const files = [];
  for (const artifact of result.output.artifacts) {
    signal.throwIfAborted();
    if (!artifact.artifactId) throw new Error('Nimi returned an artifact without a readable ID');
    const output = await services.ai.artifacts.read(artifact.artifactId);
    const filename = randomUUID();
    await writeFile(path.join(directory, filename), output.bytes, { flag: 'wx', mode: 0o600 });
    signal.throwIfAborted();
    files.push({ filename, mime: output.mimeType });
  }
  return { files };
}

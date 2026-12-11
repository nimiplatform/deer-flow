import { collectNimiTextStream } from '@nimiplatform/sdk/ai';
import type { NimiLocalAppTextTurnInput, NimiLocalAppTextPart } from '@nimiplatform/sdk/app';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';

type Services = NimiElectronAppBusinessServices;
type RunEvent =
  Parameters<typeof collectNimiTextStream>[0] extends AsyncIterable<infer Event> ? Event : never;

async function prepareTurn(services: Services, input: NimiLocalAppTextTurnInput, signal: AbortSignal) {
  const messages = [];
  for (const message of input.messages) {
    if (!message.parts) {
      messages.push(message);
      continue;
    }
    const parts: NimiLocalAppTextPart[] = [];
    for (const part of message.parts) {
      if (part.type !== 'image-url' || !part.url.startsWith('data:')) {
        parts.push(part);
        continue;
      }
      const data = /^data:(image\/(?:jpeg|png|webp|gif));base64,([a-zA-Z0-9+/]+=*)$/.exec(part.url);
      if (!data) throw new Error('Invalid image attachment');
      const mimeType = data[1] as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
      signal.throwIfAborted();
      const result = await services.ai.artifacts.uploadStream({ mimeType, body: Buffer.from(data[2]!, 'base64'), signal });
      parts.push({ type: 'artifact-ref', artifactId: result.artifactId, mediaType: mimeType });
    }
    messages.push({ ...message, parts });
  }
  signal.throwIfAborted();
  return { ...input, messages };
}

export async function generateText(
  services: Services,
  input: NimiLocalAppTextTurnInput,
  signal: AbortSignal,
  onText?: (delta: string) => void,
) {
  const turn = await prepareTurn(services, input, signal);
  if (!onText) {
    const result = await services.ai.scenario.execute(
      { ...turn, type: 'text-generate' },
      { signal, selection: { slotId: 'main' } },
    );
    signal.throwIfAborted();
    if (result.output.type !== 'text-generate') throw new Error('Unexpected Nimi text result');
    return result.output;
  }
  const stream = await services.ai.text.streamTurn({ ...turn, selection: { slotId: 'main' } });
  let closing: Promise<void> | undefined;
  const cancel = () => {
    closing ??= stream.cancel();
    void closing.catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    if (signal.aborted) {
      cancel();
      signal.throwIfAborted();
    }
    async function* events(): AsyncGenerator<RunEvent> {
      for await (const event of stream) {
        signal.throwIfAborted();
        switch (event.type) {
          case 'delta':
            onText!(event.text);
            yield { type: 'text-delta', text: event.text, itemIndex: event.itemIndex };
            break;
          case 'tool-call':
            yield { type: 'tool-call', toolCall: event.toolCall, itemIndex: event.itemIndex };
            break;
          case 'reasoning-summary':
            yield {
              type: 'reasoning-summary-delta',
              text: event.text,
              itemIndex: event.itemIndex,
              itemCompleted: event.itemCompleted,
            };
            break;
          case 'reasoning-continuity':
            yield {
              type: 'reasoning-continuity',
              carrier: { ...event.carrier, payload: new Uint8Array(event.carrier.payload) },
              itemIndex: event.itemIndex,
              itemCompleted: true,
            };
            break;
          case 'completed':
            yield { type: 'done', usage: event.usage, finishReason: event.finishReason };
            return;
          case 'failed':
            throw new Error(event.reasonCode);
        }
      }
      throw new Error('Nimi text stream ended before completion');
    }
    const result = await collectNimiTextStream(events());
    signal.throwIfAborted();
    return {
      finishReason: result.finishReason,
      usage: result.usage,
      items: result.outputItems?.map((item) =>
        item.type === 'reasoning-continuity'
          ? { ...item, carrier: { ...item.carrier, payload: Array.from(item.carrier.payload) } }
          : item,
      ),
    };
  } finally {
    signal.removeEventListener('abort', cancel);
    await (closing ?? stream.cancel());
  }
}

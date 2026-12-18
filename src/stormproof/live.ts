/**
 * One streaming OpenAI-compatible chat completion against Thesys (or
 * MODEL_BASE_URL): no tools, no retries, bounded in time and size. It yields
 * text pieces as they arrive. The caller validates the whole program at the
 * end, so nothing here is trusted.
 */
import { MAX_PROGRAM_CHARS } from "./program.ts";

export interface LiveOptions {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  fetch: typeof fetch;
  /** Aborts the upstream request when the browser goes away. */
  signal?: AbortSignal;
}

const MAX_STREAM_CHARS = MAX_PROGRAM_CHARS * 2;
/** Raw bytes and one line are capped too, so keepalives or a missing newline cannot grow memory. */
const MAX_RAW_CHARS = 1_048_576;
const MAX_LINE_CHARS = 65_536;
const DONE = Symbol('done');

export class ProviderError extends Error {}

function deltaOf(line: string): string | null | typeof DONE {
  if (!line.startsWith('data:')) return null;
  const payload = line.slice(5).trim();
  if (payload === '[DONE]') return DONE;
  if (!payload) return null;
  try {
    const json = JSON.parse(payload) as { choices?: { delta?: { content?: unknown } }[] };
    const content = json.choices?.[0]?.delta?.content;
    return typeof content === 'string' ? content : null;
  } catch {
    throw new ProviderError('provider sent a malformed stream event');
  }
}

export async function* streamCompletion(o: LiveOptions, system: string, user: string): AsyncGenerator<string> {
  const timeout = AbortSignal.timeout(o.timeoutMs);
  const res = await o.fetch(`${o.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${o.apiKey}` },
    body: JSON.stringify({
      model: o.model,
      stream: true,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
    signal: o.signal ? AbortSignal.any([timeout, o.signal]) : timeout,
  });
  if (!res.ok || !res.body) throw new ProviderError(`provider status ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  let raw = 0;
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const chunk = decoder.decode(value, { stream: !done });
      raw += chunk.length;
      if (raw > MAX_RAW_CHARS) throw new ProviderError('provider response too large');
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');
      if (buffer.length > MAX_LINE_CHARS) throw new ProviderError('provider sent an over-long line');
      for (const line of lines) {
        const piece = deltaOf(line.trim());
        // [DONE] ends the answer even if the provider leaves the body open.
        if (piece === DONE) return;
        if (!piece) continue;
        total += piece.length;
        if (total > MAX_STREAM_CHARS) throw new ProviderError('provider response too large');
        yield piece;
      }
      if (done) {
        finished = true;
        return;
      }
    }
  } finally {
    // Stopping early (caller break, error, oversize) closes the upstream stream.
    if (!finished) await reader.cancel().catch(() => undefined);
  }
}

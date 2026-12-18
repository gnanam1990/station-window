/** Reads the ask route's server-sent events from a same-origin fetch. */
export interface AskEventMsg { event: string; data: unknown }
export type AskFn = (
  claimId: string,
  body: { question: string; stationChoice?: string },
  signal: AbortSignal,
) => AsyncIterable<AskEventMsg>;

const MAX_BUFFER = 1_048_576;

export function fetchAsk(csrf: () => string | null): AskFn {
  return async function* (claimId, body, signal) {
    const headers: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream" };
    const token = csrf();
    if (token) headers["x-csrf-token"] = token;
    const res = await fetch(`/api/claims/${encodeURIComponent(claimId)}/ask`, {
      method: "POST", headers, body: JSON.stringify(body), credentials: "same-origin", signal,
    });
    if (!res.ok || !res.body) {
      const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(err.error?.message ?? `ask failed (HTTP ${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, "\n");
      if (buffer.length > MAX_BUFFER) throw new Error("answer too large");
      const blocks = buffer.split("\n\n");
      buffer = done ? "" : (blocks.pop() ?? "");
      for (const block of blocks) {
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (event && data) yield { event, data: JSON.parse(data) as unknown };
      }
      if (done) return;
    }
  };
}

import { describe, expect, it } from "vitest";
import { FrozenClock } from "../../src/core/clock.ts";
import { runAsk, type AskEvent, type LiveConfig } from "../../src/stormproof/ask.ts";
import { buildClaimFacts } from "../../src/stormproof/facts.ts";
import { createMonidClient } from "../../src/stormproof/monid.ts";
import { replayProgram } from "../../src/stormproof/program.ts";

const facts = buildClaimFacts("claim-demo-1", { clock: new FrozenClock(new Date("2026-06-12T15:00:00Z")), monid: createMonidClient("fixture") });

const LIVE_PROGRAM = [
  'root = Answer("proof", [main, badge])',
  'main = CitationNote("citation")',
  'badge = EvidenceBadge("evidence")',
].join("\n");

function sseFetch(content: string, status = 200): typeof fetch {
  return (async () => {
    const chunks = content.match(/[\s\S]{1,25}/g) ?? [];
    const body = chunks.map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(status === 200 ? body : "nope", { status, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
}

const live = (fetchImpl: typeof fetch): LiveConfig => ({
  baseUrl: "https://api.thesys.dev/v1", model: "test-model", apiKey: "test-key", timeoutMs: 5_000, fetch: fetchImpl,
});

async function collect(gen: AsyncGenerator<AskEvent>): Promise<AskEvent[]> {
  const out: AskEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

const done = (events: AskEvent[]) => events.at(-1)!;

describe("runAsk", () => {
  it("replay streams the code-built program and labels it replay", async () => {
    const events = await collect(runAsk({ question: "Did the storm hit my house?", facts, signal: new AbortController().signal }));
    expect(events[0]!.event).toBe("facts");
    expect(events[0]!.data).toMatchObject({ mode: "replay", digest: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(events.filter((e) => e.event === "delta").map((e) => (e.data as { text: string }).text).join("")).toBe(replayProgram("storm", facts));
    expect(done(events)).toEqual({ event: "done", data: { mode: "replay", intent: "storm", program: replayProgram("storm", facts) } });
  });

  it("live returns a valid model program and never streams raw model text", async () => {
    const events = await collect(runAsk({ question: "Show the proof note", facts, live: live(sseFetch(LIVE_PROGRAM)), signal: new AbortController().signal }));
    expect(events.some((e) => e.event === "delta")).toBe(false);
    expect(events.some((e) => e.event === "progress")).toBe(true);
    expect(done(events).data).toEqual({ mode: "live", intent: "proof", program: LIVE_PROGRAM });
  });

  it("falls back to the labelled code-built program when the model breaks the rules", async () => {
    const bad = LIVE_PROGRAM.replace('Answer("proof"', 'Answer("Your claim is covered"');
    const events = await collect(runAsk({ question: "Show the proof note", facts, live: live(sseFetch(bad)), signal: new AbortController().signal }));
    expect(done(events).data).toMatchObject({ mode: "replay", fallback: "invalid_output", program: replayProgram("proof", facts) });
    expect((done(events).data as { errors: string[] }).errors.length).toBeGreaterThan(0);
  });

  it("falls back when the provider is down", async () => {
    const events = await collect(runAsk({ question: "What are my items worth?", facts, live: live(sseFetch("", 503)), signal: new AbortController().signal }));
    expect(done(events).data).toMatchObject({ mode: "replay", fallback: "provider_unavailable", program: replayProgram("contents", facts) });
  });

  it("sends the provider references only, with the key in the header", async () => {
    let sent: { url: string; init: RequestInit } | null = null;
    const spy = (async (url: string, init: RequestInit) => { sent = { url, init }; return sseFetch(LIVE_PROGRAM)(url, init); }) as unknown as typeof fetch;
    await collect(runAsk({ question: "Did gusts pass 58 mph?", facts, live: live(spy), signal: new AbortController().signal }));
    expect(sent!.url).toBe("https://api.thesys.dev/v1/chat/completions");
    expect((sent!.init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const body = String(sent!.init.body);
    expect(body).not.toMatch(/58|64|379\.50|SYN-WU|2026-06/);
  });
});

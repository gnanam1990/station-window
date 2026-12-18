/**
 * The "Ask the claim" run, independent of HTTP. It yields server-sent events:
 *   facts    { facts, digest, mode }   every figure the answer may show
 *   delta    { text }                  replay only: pieces of the code-built program
 *   progress { chars }                 live only: the model is working (raw text never leaves)
 *   done     { mode, intent, program, fallback?, errors? }  the validated program to render
 *
 * Replay (the default, no key) streams the code-built program. Live asks the
 * model to pick and order components; invalid output or a provider failure
 * falls back to the code-built program, labelled. Nothing here writes.
 */
import { contentDigest } from "../core/ids.ts";
import type { ClaimFacts } from "./facts.ts";
import { streamCompletion } from "./live.ts";
import {
  classifyIntent, extractProgram, modelInput, replayProgram, systemPrompt, validateProgram, type Intent,
} from "./program.ts";

export interface LiveConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  fetch: typeof fetch;
}

export interface AskEvent { event: "facts" | "delta" | "progress" | "done" | "error"; data: unknown }

export interface AskDone {
  mode: "live" | "replay";
  intent: Intent;
  program: string;
  fallback?: "provider_unavailable" | "invalid_output";
  errors?: string[];
}

export interface AskRun {
  question: string;
  facts: ClaimFacts;
  /** Present only when live generation is configured; otherwise replay. */
  live?: LiveConfig;
  delayMs?: number;
  signal: AbortSignal;
}

let cachedPrompt: string | null = null;
const prompt = () => (cachedPrompt ??= systemPrompt());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function* liveRun(run: AskRun, cfg: LiveConfig, intent: Intent): AsyncGenerator<AskEvent, AskDone> {
  const fallback = replayProgram(intent, run.facts);
  let text = "";
  try {
    const pieces = streamCompletion({ ...cfg, signal: run.signal }, prompt(), modelInput(run.question, intent, run.facts));
    for await (const piece of pieces) {
      text += piece;
      yield { event: "progress", data: { chars: text.length } };
    }
  } catch (e) {
    console.error("[ask] provider failed:", e instanceof Error ? e.message : "unknown");
    return { mode: "replay", intent, program: fallback, fallback: "provider_unavailable" };
  }
  try {
    const program = extractProgram(text);
    const check = validateProgram(program, run.facts);
    return check.ok
      ? { mode: "live", intent, program }
      : { mode: "replay", intent, program: fallback, fallback: "invalid_output", errors: check.errors };
  } catch (e) {
    console.error("[ask] validation crashed:", e instanceof Error ? e.message : "unknown");
    return { mode: "replay", intent, program: fallback, fallback: "invalid_output", errors: ["validator failed"] };
  }
}

async function* replayRun(run: AskRun, intent: Intent): AsyncGenerator<AskEvent, AskDone> {
  const program = replayProgram(intent, run.facts);
  for (const line of program.split(/(?<=\n)/)) {
    if (run.signal.aborted) break;
    yield { event: "delta", data: { text: line } };
    if (run.delayMs) await sleep(run.delayMs);
  }
  return { mode: "replay", intent, program };
}

export async function* runAsk(run: AskRun): AsyncGenerator<AskEvent> {
  const intent = classifyIntent(run.question);
  const mode = run.live ? "live" : "replay";
  yield { event: "facts", data: { facts: run.facts, digest: contentDigest(run.facts), mode } };
  const inner = run.live ? liveRun(run, run.live, intent) : replayRun(run, intent);
  try {
    let step = await inner.next();
    while (!step.done) {
      yield step.value;
      step = await inner.next();
    }
    yield { event: "done", data: step.value };
  } finally {
    await inner.return(undefined as never);
  }
}

export const toSse = (e: AskEvent) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`;

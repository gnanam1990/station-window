import "./privateRenderer.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Renderer } from "@openuidev/react-lang";
import type { ApiClient } from "../api.ts";
import type { ClaimFacts } from "../../stormproof/facts.ts";
import { fetchAsk, type AskFn } from "./askStream.ts";
import { HostControlsContext, HostFactsContext, stormLibrary } from "./library.tsx";

export type { AskFn } from "./askStream.ts";

export const SAMPLE_QUESTIONS = [
  "Did the storm hit my house on 9 June?",
  "Show the proof note for the adjuster",
  "What is my ruined contents list worth?",
  "What dates do I need to hit?",
] as const;

interface Done { mode: "live" | "replay"; program: string; fallback?: string }
interface View { facts: ClaimFacts | null; program: string; streaming: boolean; done: Done | null }

const EMPTY: View = { facts: null, program: "", streaming: false, done: null };

export function ClaimAsk({ client, claimId, onError, ask }: {
  client: ApiClient; claimId: string; onError: (e: unknown) => void; ask?: AskFn;
}) {
  const askFn = useMemo(() => ask ?? fetchAsk(() => client.csrf), [ask, client]);
  const [claims, setClaims] = useState<{ id: string; label: string }[]>([]);
  const [question, setQuestion] = useState("");
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);
  const [stationChoice, setStationChoice] = useState<string | undefined>(undefined);
  const [view, setView] = useState<View>(EMPTY);
  const running = useRef<AbortController | null>(null);

  useEffect(() => {
    client.get<{ items: { id: string; label: string }[] }>("/api/claims").then((r) => setClaims(r.items)).catch(onError);
  }, [client, onError]);

  useEffect(() => {
    setView(EMPTY); setStationChoice(undefined); setLastQuestion(null);
    return () => running.current?.abort();
  }, [claimId]);

  const run = useCallback(async (q: string, choice: string | undefined) => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setLastQuestion(q);
    setView({ ...EMPTY, streaming: true });
    let sawDone = false;
    try {
      for await (const msg of askFn(claimId, { question: q, ...(choice ? { stationChoice: choice } : {}) }, controller.signal)) {
        if (controller.signal.aborted) return;
        if (msg.event === "error") throw new Error((msg.data as { message?: string }).message ?? "the answer failed");
        if (msg.event === "facts") setView((v) => ({ ...v, facts: (msg.data as { facts: ClaimFacts }).facts }));
        if (msg.event === "delta") setView((v) => ({ ...v, program: v.program + (msg.data as { text: string }).text }));
        if (msg.event === "done") {
          const done = msg.data as Done;
          sawDone = true;
          // A station choice counts only once the server answered with it.
          setStationChoice(choice);
          setView((v) => ({ ...v, program: done.program, streaming: false, done }));
        }
      }
      if (!sawDone && !controller.signal.aborted) throw new Error("the answer stream ended early; ask again");
    } catch (e) {
      if (!controller.signal.aborted) { onError(e); setView((v) => ({ ...v, streaming: false })); }
    }
  }, [askFn, claimId, onError]);

  const controls = useMemo(() => ({
    chooseStation: (externalId: string) => { void run(lastQuestion ?? SAMPLE_QUESTIONS[0], externalId); },
  }), [lastQuestion, run]);

  const mode = view.done?.mode ?? (view.streaming ? "…" : null);

  return (
    <section className="claim-ask" aria-labelledby="claim-ask-title">
      <h2 id="claim-ask-title">Stormproof: ask the claim</h2>
      <p className="muted">
        Synthetic claims and fixture Monid data. The desk computes every figure; the model only picks and orders the screen.
        Nothing here files, submits or decides a claim.
      </p>
      <label htmlFor="claim-pick">Claim</label>{" "}
      <select id="claim-pick" value={claimId} onChange={(e) => { location.hash = `#/claim/${encodeURIComponent(e.target.value)}`; }}>
        {claims.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
      <div className="sample-questions">
        {SAMPLE_QUESTIONS.map((q) => (
          <button key={q} type="button" disabled={view.streaming} onClick={() => void run(q, stationChoice)}>{q}</button>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); if (question.trim()) void run(question.trim(), stationChoice); }}>
        <label htmlFor="claim-question">Ask about this claim</label>
        <input id="claim-question" maxLength={500} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <button type="submit" disabled={view.streaming || !question.trim()}>Ask</button>
      </form>
      {mode && (
        <p data-testid="screen-mode" className="ask-mode" aria-live="polite">
          {view.streaming ? "Building the screen…" : mode === "live" ? "Screen arranged by the live model, checked by the desk" : "Screen: replay (code-built)"}
          {view.done?.fallback ? ` · the model answer was not used (${view.done.fallback.replaceAll("_", " ")})` : ""}
          {stationChoice ? ` · station chosen by you: ${stationChoice}` : ""}
        </p>
      )}
      {view.facts && view.program && (
        <HostFactsContext.Provider value={view.facts}>
          <HostControlsContext.Provider value={controls}>
            <Renderer response={view.program} library={stormLibrary} isStreaming={view.streaming} />
          </HostControlsContext.Provider>
        </HostFactsContext.Provider>
      )}
    </section>
  );
}

/**
 * Stormproof "Ask the claim" routes. Read-only: they never write to the
 * database, the outbox or the audit log, and never call a paid API.
 *
 *   GET  /api/claims              the synthetic claims (analyst and editor)
 *   POST /api/claims/:id/ask      { question, stationChoice? } → text/event-stream
 *
 * The role comes from the credential, never from the question. A station
 * choice is accepted only from the address's candidates.
 */
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { requireRole } from "../auth.ts";
import type { AppConfig } from "../config.ts";
import type { Clock } from "../core/clock.ts";
import { ApiError, badRequest, rateLimited, unprocessable } from "../core/errors.ts";
import { contentDigest } from "../core/ids.ts";
import { runAsk, toSse, type LiveConfig } from "../stormproof/ask.ts";
import { buildClaimFacts, listClaims, type ClaimFacts } from "../stormproof/facts.ts";
import { createMonidClient, MonidLiveBlocked } from "../stormproof/monid.ts";

const MAX_QUESTION = 500;
const MINUTE_MS = 60_000;
const STATION_ID = /^[A-Za-z0-9-]{1,64}$/;
/** Live generation is a paid model call: cap how many run at once across the desk. */
const MAX_LIVE_IN_FLIGHT = 4;

function rateLimiter(perMinute: number) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    for (const [k, times] of hits) if (times.every((t) => now - t >= MINUTE_MS)) hits.delete(k);
    const recent = (hits.get(key) ?? []).filter((t) => now - t < MINUTE_MS);
    if (recent.length >= perMinute) return false;
    hits.set(key, [...recent, now]);
    return true;
  };
}

function parseBody(raw: unknown): { question: string; stationChoice?: string } {
  const body = (typeof raw === "object" && raw !== null ? raw : {}) as { question?: unknown; stationChoice?: unknown };
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question || question.length > MAX_QUESTION) throw badRequest(`question must be 1 to ${MAX_QUESTION} characters`);
  if (body.stationChoice === undefined || body.stationChoice === null) return { question };
  if (typeof body.stationChoice !== "string" || !STATION_ID.test(body.stationChoice)) throw badRequest("stationChoice must be a station id");
  return { question, stationChoice: body.stationChoice };
}

export function registerAskRoutes(app: FastifyInstance, config: AppConfig, clock: Clock) {
  const monid = createMonidClient(config.monidMode);
  const allow = rateLimiter(config.askPerMinute);
  let liveInFlight = 0;
  const live: LiveConfig | undefined = config.askMode === "live" && config.thesysApiKey && config.modelName
    ? {
      baseUrl: config.modelBaseUrl, model: config.modelName, apiKey: config.thesysApiKey,
      timeoutMs: config.modelTimeoutMs, fetch: config.askFetchOverride ?? fetch,
    }
    : undefined;

  app.get("/api/claims", async (req) => {
    requireRole(req.ctx, "analyst");
    return { items: listClaims(), monidMode: monid.mode, generation: live ? "live" : "replay" };
  });

  app.post("/api/claims/:id/ask", async (req, reply) => {
    requireRole(req.ctx, "analyst");
    const { id } = req.params as { id: string };
    const { question, stationChoice } = parseBody(req.body);
    let facts: ClaimFacts;
    try {
      facts = buildClaimFacts(id, { clock, monid, stationChoice });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if (e instanceof MonidLiveBlocked) throw new ApiError(503, e.code, e.message);
      if (e instanceof Error && /not a candidate/.test(e.message)) throw unprocessable("station_not_candidate", e.message);
      throw e;
    }
    if (!allow(req.ctx.principalId)) throw rateLimited("too many questions; wait a minute", 60);
    if (live && liveInFlight >= MAX_LIVE_IN_FLIGHT) throw rateLimited("the desk is answering other questions; try again shortly", 5);

    const controller = new AbortController();
    // The response closing before it finished means the person went away: stop the upstream call.
    reply.raw.on("close", () => { if (!reply.raw.writableFinished) controller.abort(); });
    if (live) liveInFlight++;
    async function* body() {
      try {
        for await (const e of runAsk({ question, facts, live, delayMs: config.askDelayMs, signal: controller.signal })) {
          yield toSse(e);
        }
      } catch (e) {
        console.error("[ask] run failed:", e instanceof Error ? e.message : "unknown");
        yield toSse({ event: "error", data: { message: "the answer failed; ask again" } });
      } finally {
        if (live) liveInFlight--;
      }
    }

    return reply
      .header("content-type", "text/event-stream; charset=utf-8")
      .header("cache-control", "no-store")
      .header("x-mode", live ? "live" : "replay")
      .header("x-facts-digest", contentDigest(facts))
      .send(Readable.from(body()));
  });
}


import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth.ts";
import { loadConfig, type AppConfig } from "../../src/config.ts";
import { FrozenClock } from "../../src/core/clock.ts";
import { ApiError } from "../../src/core/errors.ts";
import { registerAskRoutes } from "../../src/routes/ask.ts";

/** The real ask routes on a bare Fastify app; the DB-backed auth hook is replaced by a role header. */
function appWith(config: Partial<AppConfig> = {}): FastifyInstance {
  const clock = new FrozenClock(new Date("2026-06-12T15:00:00Z"));
  const app = Fastify();
  app.decorateRequest("ctx");
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ApiError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    return reply.status(500).send({ error: { code: "internal" } });
  });
  app.addHook("preHandler", async (req) => {
    req.ctx = { deskId: "d", deskSlug: "desk", principalId: String(req.headers["x-who"] ?? "p1"), role: req.headers["x-role"] as Role, authKind: "api_key", clock };
  });
  registerAskRoutes(app, { ...loadConfig({}), ...config }, clock);
  return app;
}

const ask = (app: FastifyInstance, payload: unknown, role = "analyst", id = "claim-demo-1") =>
  app.inject({ method: "POST", url: `/api/claims/${id}/ask`, headers: { "x-role": role, "content-type": "application/json" }, payload: payload as never });

const LIVE_PROGRAM = 'root = Answer("Proof", [main, badge])\nmain = CitationNote("citation")\nbadge = EvidenceBadge("evidence")';
const fakeProvider = (async () => new Response(
  `data: ${JSON.stringify({ choices: [{ delta: { content: LIVE_PROGRAM } }] })}\n\ndata: [DONE]\n\n`,
  { status: 200, headers: { "content-type": "text/event-stream" } },
)) as typeof fetch;

let app: FastifyInstance;
afterEach(async () => app?.close());

describe("ask route (no database)", () => {
  it("streams a replay answer with mode and digest headers", async () => {
    app = appWith();
    const res = await ask(app, { question: "What dates do I need to hit?" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-mode"]).toBe("replay");
    expect(res.headers["x-facts-digest"]).toMatch(/^[a-f0-9]{64}$/);
    expect(res.body).toMatch(/^event: facts\n/);
    expect(res.body).toContain('DeadlineList([\\"dl-notice\\", \\"dl-proof\\"])');
    expect(res.body).toMatch(/event: done\ndata: \{"mode":"replay","intent":"deadlines"/);
  });

  it("uses the live model only when generation mode, key and model are all set", async () => {
    app = appWith({ askMode: "live", thesysApiKey: "k", modelName: "m", askFetchOverride: fakeProvider });
    const res = await ask(app, { question: "Show the proof note for the adjuster" });
    expect(res.headers["x-mode"]).toBe("live");
    expect(res.body).toContain('"mode":"live","intent":"proof"');
    await app.close();
    app = appWith({ askMode: "live", thesysApiKey: "", modelName: "m", askFetchOverride: fakeProvider });
    expect((await ask(app, { question: "Show the proof note" })).headers["x-mode"]).toBe("replay");
  });

  it("refuses roles, bad bodies, unknown claims and non-candidate stations", async () => {
    app = appWith();
    const q = { question: "Did the storm hit?" };
    expect((await ask(app, q, "auditor")).statusCode).toBe(403);
    expect((await ask(app, q, "worker")).statusCode).toBe(403);
    expect((await ask(app, q, "editor")).statusCode).toBe(200);
    expect((await ask(app, {})).statusCode).toBe(400);
    expect((await ask(app, { question: "x".repeat(501) })).statusCode).toBe(400);
    expect((await ask(app, { ...q, stationChoice: "../x" })).statusCode).toBe(400);
    expect((await ask(app, q, "analyst", "nope")).statusCode).toBe(404);
    expect((await ask(app, { ...q, stationChoice: "SYN-WU-ELM01" }, "analyst", "claim-demo-2")).statusCode).toBe(422);
    expect((await ask(app, { ...q, stationChoice: "SYN-WU-RIV01" }, "analyst", "claim-demo-2")).statusCode).toBe(200);
  });

  it("returns 503 rather than calling Monid live", async () => {
    app = appWith({ monidMode: "live" });
    const res = await ask(app, { question: "Did the storm hit?" });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("monid_live_blocked");
  });

  it("rate-limits each person", async () => {
    app = appWith({ askPerMinute: 2 });
    const q = { question: "Did the storm hit?" };
    expect((await ask(app, q)).statusCode).toBe(200);
    expect((await ask(app, q)).statusCode).toBe(200);
    expect((await ask(app, q)).statusCode).toBe(429);
  });

  it("lists claims for analysts only", async () => {
    app = appWith();
    const res = await app.inject({ method: "GET", url: "/api/claims", headers: { "x-role": "analyst" } });
    expect(res.json()).toMatchObject({ monidMode: "fixture", generation: "replay" });
    expect((await app.inject({ method: "GET", url: "/api/claims", headers: { "x-role": "auditor" } })).statusCode).toBe(403);
  });
});

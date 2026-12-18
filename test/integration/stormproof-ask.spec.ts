import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, makeTestEnv, seed, login, type TestEnv } from "../helpers.ts";
import type { SeededKeys } from "../../src/seed.ts";

let env: TestEnv;
let keys: SeededKeys;

function events(body: string) {
  return body.trim().split("\n\n").map((block) => {
    const event = /^event: (.+)$/m.exec(block)?.[1];
    const data = JSON.parse(/^data: (.+)$/m.exec(block)?.[1] ?? "null");
    return { event, data };
  });
}

beforeAll(async () => {
  env = await makeTestEnv();
  keys = await seed(env);
});
afterAll(async () => env?.close());

describe("POST /api/claims/:id/ask (Stormproof, replay)", () => {
  it("lists the synthetic claims for an analyst", async () => {
    const res = await api(env, "GET", "/api/claims", { key: keys.keys.analyst });
    expect(res.status).toBe(200);
    expect((res.body as { items: { id: string }[] }).items.map((c) => c.id)).toEqual(["claim-demo-1", "claim-demo-2"]);
  });

  it("streams facts and a validated replay program, labelled replay", async () => {
    const res = await env.app.inject({
      method: "POST", url: "/api/claims/claim-demo-1/ask",
      headers: { authorization: `Bearer ${keys.keys.analyst}`, "content-type": "application/json" },
      payload: { question: "Did the storm hit my house on 9 June?" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/event-stream/);
    expect(res.headers["x-mode"]).toBe("replay");
    expect(res.headers["x-facts-digest"]).toMatch(/^[a-f0-9]{64}$/);
    const ev = events(res.body);
    expect(ev[0]!.event).toBe("facts");
    expect(ev.at(-1)).toMatchObject({ event: "done", data: { mode: "replay", intent: "storm" } });
    expect(ev.at(-1)!.data.program).toContain('StormProofCard("storm")');
  });

  it("uses only a station the person chose from the candidates", async () => {
    const ok = await api(env, "POST", "/api/claims/claim-demo-2/ask", {
      key: keys.keys.analyst, payload: { question: "Did the storm hit?", stationChoice: "SYN-WU-RIV02" },
    });
    expect(ok.status).toBe(200);
    const bad = await api(env, "POST", "/api/claims/claim-demo-2/ask", {
      key: keys.keys.analyst, payload: { question: "Did the storm hit?", stationChoice: "SYN-WU-ELM01" },
    });
    expect(bad.status).toBe(422);
  });

  it("refuses auditors and workers, unknown claims and bad questions", async () => {
    const q = { question: "Did the storm hit?" };
    expect((await api(env, "POST", "/api/claims/claim-demo-1/ask", { key: keys.keys.auditor, payload: q })).status).toBe(403);
    expect((await api(env, "POST", "/api/claims/claim-demo-1/ask", { key: keys.keys.worker, payload: q })).status).toBe(403);
    expect((await api(env, "POST", "/api/claims/nope/ask", { key: keys.keys.analyst, payload: q })).status).toBe(404);
    expect((await api(env, "POST", "/api/claims/claim-demo-1/ask", { key: keys.keys.analyst, payload: { question: "" } })).status).toBe(400);
    expect((await api(env, "POST", "/api/claims/claim-demo-1/ask", { key: keys.keys.analyst, payload: { question: "x".repeat(501) } })).status).toBe(400);
    expect((await api(env, "POST", "/api/claims/claim-demo-1/ask", { payload: q })).status).toBe(401);
  });

  it("needs the CSRF header for a browser session", async () => {
    const s = await login(env, keys.keys.analyst);
    const noCsrf = await api(env, "POST", "/api/claims/claim-demo-1/ask", { headers: s.getHeaders(), payload: { question: "Did the storm hit?" } });
    expect(noCsrf.status).toBe(401);
    const withCsrf = await api(env, "POST", "/api/claims/claim-demo-1/ask", { headers: s.headers(), payload: { question: "Did the storm hit?" } });
    expect(withCsrf.status).toBe(200);
  });
});

describe("Stormproof ask in live Monid mode", () => {
  let liveEnv: TestEnv;
  beforeAll(async () => { liveEnv = await makeTestEnv({ config: { monidMode: "live" } }); });
  afterAll(async () => liveEnv?.close());

  it("refuses with 503 instead of making a paid Monid call", async () => {
    const k = await seed(liveEnv, "desk-live");
    const res = await api(liveEnv, "POST", "/api/claims/claim-demo-1/ask", { key: k.keys.analyst, payload: { question: "Did the storm hit?" } });
    expect(res.status).toBe(503);
    expect((res.body as { error: { code: string } }).error.code).toBe("monid_live_blocked");
  });
});

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { FrozenClock } from "../../src/core/clock.ts";
import { buildClaimFacts, listClaims, resolveStation } from "../../src/stormproof/facts.ts";
import { createMonidClient, MonidLiveBlocked } from "../../src/stormproof/monid.ts";

const clock = new FrozenClock(new Date("2026-06-12T15:00:00Z"));
const monid = createMonidClient("fixture");

describe("Stormproof station resolution", () => {
  it("resolves a documented alias with exactly one station", () => {
    const r = resolveStation("elm-court");
    expect(r.status).toBe("resolved");
    expect(r.resolved?.externalId).toBe("SYN-WU-ELM01");
    expect(r.candidates).toHaveLength(1);
  });

  it("refuses to pick when an alias matches two stations", () => {
    const r = resolveStation("riverside");
    expect(r.status).toBe("ambiguous");
    expect(r.resolved).toBeNull();
    expect(r.candidates.map((c) => c.externalId)).toEqual(["SYN-WU-RIV01", "SYN-WU-RIV02"]);
  });

  it("treats an undocumented or unknown alias as unknown", () => {
    expect(resolveStation("river").status).toBe("unknown");
    expect(resolveStation("nowhere").status).toBe("unknown");
  });

  it("accepts a person's choice only from the alias candidates", () => {
    expect(resolveStation("riverside", "SYN-WU-RIV02").resolved?.externalId).toBe("SYN-WU-RIV02");
    expect(() => resolveStation("riverside", "SYN-WU-ELM01")).toThrow(/not a candidate/);
  });
});

describe("Stormproof claim facts (fixture Monid)", () => {
  it("lists only the synthetic claims", () => {
    expect(listClaims().map((c) => c.id)).toEqual(["claim-demo-1", "claim-demo-2"]);
  });

  it("measures the storm inside the claim's local day with existing window code", () => {
    const f = buildClaimFacts("claim-demo-1", { clock, monid });
    expect(f.storm.status).toBe("measured");
    expect(f.storm.window).toEqual({
      startUtc: "2026-06-09T05:00:00.000Z",
      endUtc: "2026-06-10T05:00:00.000Z",
      kind: "civil",
      localDate: "2026-06-09",
      zone: "America/Chicago",
    });
    expect(f.storm.peakGust).toBe("64");
    expect(f.storm.peakGustLocal).toBe("15:25");
    expect(f.storm.precipTotal).toBe("1.35");
    expect(f.storm.usableCount).toBe(3);
    expect(f.storm.trigger).toEqual({ variable: "wind_gust", operator: "gte", threshold: "58", unit: "mph", typedBy: "policyholder" });
    expect(f.storm.triggerMet).toBe(true);
  });

  it("lists every capture in time order and says why each excluded one is out", () => {
    const f = buildClaimFacts("claim-demo-1", { clock, monid });
    expect(f.observations.map((o) => o.reason)).toEqual([
      "outside_local_day", null, null, "failed_quality_check", null, "outside_local_day",
    ]);
    expect(f.observations.every((o, i) => o.id === `obs-${i + 1}`)).toBe(true);
  });

  it("labels the Monid source and its capture time, never as live", () => {
    const f = buildClaimFacts("claim-demo-1", { clock, monid });
    expect(f.evidence.monidMode).toBe("fixture");
    expect(f.evidence.synthetic).toBe(true);
    expect(f.storm.source).toEqual({
      name: "Weather Underground station history via Monid",
      capturedAt: "2026-06-10T14:05:00Z",
      mode: "fixture",
    });
    expect(f.citation.lines.join(" ")).toMatch(/fixture replay, captured 2026-06-10T14:05:00Z/);
    expect(f.citation.lines.join(" ")).not.toMatch(/covered|valid claim|approved/i);
  });

  it("prices contents from listed offers and totals them exactly", () => {
    const f = buildClaimFacts("claim-demo-1", { clock, monid });
    expect(f.items.map((i) => [i.id, i.status, i.low, i.high])).toEqual([
      ["item-tv", "priced", "379.50", "499.00"],
      ["item-sofa", "priced", "899.00", "1149.99"],
      ["item-laptop", "priced", "1498.00", "1624.50"],
      ["item-rug", "no_offers", null, null],
    ]);
    expect(f.contents).toMatchObject({ low: "2776.50", high: "3273.49", currency: "USD", pricedCount: 3, unpricedCount: 1 });
  });

  it("counts days only to deadlines the policyholder typed", () => {
    const f = buildClaimFacts("claim-demo-1", { clock, monid });
    expect(f.deadlines).toEqual([
      { id: "dl-notice", label: "Notice of loss", date: "2026-06-23", daysRemaining: 11, status: "open", typedBy: "policyholder" },
      { id: "dl-proof", label: "Proof of loss form", date: "2026-08-08", daysRemaining: 57, status: "open", typedBy: "policyholder" },
    ]);
    const later = buildClaimFacts("claim-demo-1", { clock: new FrozenClock(new Date("2026-07-01T12:00:00Z")), monid });
    expect(later.deadlines[0]).toMatchObject({ daysRemaining: -8, status: "passed" });
  });

  it("has no storm figures while the station is ambiguous", () => {
    const f = buildClaimFacts("claim-demo-2", { clock, monid });
    expect(f.station.status).toBe("ambiguous");
    expect(f.storm.status).toBe("station_unresolved");
    expect(f.storm.peakGust).toBeNull();
    expect(f.observations).toEqual([]);
  });

  it("measures the station a person chose, and the stations disagree", () => {
    const one = buildClaimFacts("claim-demo-2", { clock, monid, stationChoice: "SYN-WU-RIV01" });
    const two = buildClaimFacts("claim-demo-2", { clock, monid, stationChoice: "SYN-WU-RIV02" });
    expect([one.storm.peakGust, one.storm.triggerMet]).toEqual(["59", true]);
    expect([two.storm.peakGust, two.storm.triggerMet]).toEqual(["41", false]);
  });

  it("rejects an unknown claim", () => {
    expect(() => buildClaimFacts("claim-nope", { clock, monid })).toThrow(/not found/);
  });

  it("never understates rain or sums different currencies", () => {
    const dir = mkdtempSync(join(tmpdir(), "monid-"));
    try {
      cpSync(join("fixtures", "monid"), dir, { recursive: true });
      const hist = join(dir, "wu-history", "SYN-WU-ELM01_2026-06-09.json");
      const h = JSON.parse(readFileSync(hist, "utf8"));
      h.observations[2].precipIn = null;
      writeFileSync(hist, JSON.stringify(h));
      const sofa = join(dir, "prices", "sofa-3seat.json");
      writeFileSync(sofa, JSON.stringify({ ...JSON.parse(readFileSync(sofa, "utf8")), currency: "EUR" }));
      const f = buildClaimFacts("claim-demo-1", { clock, monid: createMonidClient("fixture", dir + sep) });
      expect(f.storm.peakGust).toBe("64");
      expect(f.storm.precipTotal).toBeNull();
      expect(f.citation.lines.join(" ")).toMatch(/precipitation not reported/);
      expect(f.contents).toMatchObject({ low: null, high: null, currency: "mixed", pricedCount: 3 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Monid client switch", () => {
  it("defaults to committed fixtures", () => {
    expect(monid.mode).toBe("fixture");
    expect(monid.stationHistory("SYN-WU-ELM01", "2026-06-09")?.capturedAt).toBe("2026-06-10T14:05:00Z");
    expect(monid.stationHistory("SYN-WU-ELM01", "2026-06-10")).toBeNull();
  });

  it("refuses path tricks in fixture lookups", () => {
    expect(() => monid.prices("../../package")).toThrow(/invalid/);
  });

  it("blocks every live call until the owner approves paid Monid use", () => {
    const live = createMonidClient("live");
    expect(live.mode).toBe("live");
    expect(() => live.stationHistory("SYN-WU-ELM01", "2026-06-09")).toThrow(MonidLiveBlocked);
    expect(() => live.prices("tv-55")).toThrow(MonidLiveBlocked);
  });
});

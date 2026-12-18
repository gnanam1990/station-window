/**
 * Monid data client for Stormproof.
 *
 * Monid is a PAID data API. This client has two modes:
 *   - "fixture" (the default): reads the committed, synthetic responses in
 *     fixtures/monid/. No network, no key, no cost.
 *   - "live" (MONID_MODE=live): DELIBERATELY BLOCKED. Every call throws
 *     MonidLiveBlocked. Wiring the real transport needs the owner's approval
 *     for paid calls and a check of Monid's real response shapes against the
 *     schemas below. Until then live mode can never spend money.
 *
 * Every fixture is validated with zod before use, like any external data.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { z } from "zod/v4";

export type MonidMode = "fixture" | "live";

export class MonidLiveBlocked extends Error {
  readonly code = "monid_live_blocked";
  constructor() {
    super("live Monid calls are paid and stay blocked until the owner approves them; use MONID_MODE=fixture");
    this.name = "MonidLiveBlocked";
  }
}

const DECIMAL = /^\d+(\.\d+)?$/;
const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

const stationHistorySchema = z.object({
  source: z.string().min(1),
  synthetic: z.boolean(),
  capturedAt: z.iso.datetime(),
  stationId: z.string().regex(SAFE_KEY),
  localDate: z.string().regex(LOCAL_DATE),
  observations: z.array(z.object({
    obsTimeUtc: z.iso.datetime(),
    windGustMph: z.string().regex(DECIMAL).nullable(),
    precipIn: z.string().regex(DECIMAL).nullable(),
    qcStatus: z.number().int(),
  })).max(2000),
});

const priceResultSchema = z.object({
  source: z.string().min(1),
  synthetic: z.boolean(),
  capturedAt: z.iso.datetime(),
  query: z.string().regex(SAFE_KEY),
  currency: z.string().regex(/^[A-Z]{3}$/),
  offers: z.array(z.object({
    id: z.string().min(1),
    title: z.string().min(1).max(200),
    price: z.string().regex(DECIMAL),
    seller: z.string().min(1).max(120),
  })).max(100),
});

export type StationHistory = z.infer<typeof stationHistorySchema>;
export type PriceResult = z.infer<typeof priceResultSchema>;

export interface MonidClient {
  readonly mode: MonidMode;
  /** Weather Underground station history for one station-local day, or null when none is on file. */
  stationHistory(stationId: string, localDate: string): StationHistory | null;
  /** Listed replacement offers for one product query, or null when none is on file. */
  prices(query: string): PriceResult | null;
}

/** Resolved from the repo root, like dist/ in app.ts. */
const FIXTURE_DIR = join(process.cwd(), "fixtures", "monid") + sep;

function readFixture<T>(path: string, schema: z.ZodType<T>): T | null {
  if (!existsSync(path)) return null;
  return schema.parse(JSON.parse(readFileSync(path, "utf8")));
}

function key(value: string, what: string): string {
  if (!SAFE_KEY.test(value)) throw new Error(`invalid ${what}`);
  return value;
}

function fixtureClient(dir: string): MonidClient {
  return {
    mode: "fixture",
    stationHistory(stationId, localDate) {
      if (!LOCAL_DATE.test(localDate)) throw new Error("invalid local date");
      return readFixture(`${dir}wu-history${sep}${key(stationId, "station id")}_${localDate}.json`, stationHistorySchema);
    },
    prices(query) {
      return readFixture(`${dir}prices${sep}${key(query, "price query")}.json`, priceResultSchema);
    },
  };
}

/** LIVE MODE SWITCH: blocked until the owner approves paid Monid calls. */
function blockedLiveClient(): MonidClient {
  return {
    mode: "live",
    stationHistory() { throw new MonidLiveBlocked(); },
    prices() { throw new MonidLiveBlocked(); },
  };
}

export function createMonidClient(mode: MonidMode, fixtureDir = FIXTURE_DIR): MonidClient {
  return mode === "live" ? blockedLiveClient() : fixtureClient(fixtureDir);
}

/**
 * Stormproof facts: the Query tools behind "Ask the claim".
 *
 * Code computes every figure here, reusing the desk's own window and decimal
 * code: localDayWindow (core/tz.ts) bounds the loss date, applyOperator /
 * maxDecimal / addDecimal (core/decimal.ts) compare and total exactly. The
 * model later only picks which of these facts to show, by reference.
 *
 * Every claim, station and Monid response is synthetic fixture data.
 */
import { readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { z } from "zod/v4";
import type { Clock } from "../core/clock.ts";
import { addDecimal, applyOperator, compareDecimal, maxDecimal, type Operator } from "../core/decimal.ts";
import { notFound } from "../core/errors.ts";
import { localDayWindow } from "../core/tz.ts";
import type { MonidClient, MonidMode, PriceResult } from "./monid.ts";

// ------------------------------------------------------------------ fixtures

/** A real calendar date: "2026-02-31" does not silently roll into March. */
const calendarDate = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y!, m! - 1, d!));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m! - 1 && t.getUTCDate() === d;
}, "not a calendar date");
const OPERATORS = ["lt", "lte", "gt", "gte", "eq", "neq"] as const;

const stationSchema = z.object({
  externalId: z.string().min(1),
  label: z.string().min(1),
  authority: z.string().min(1),
  zone: z.string().min(1),
  aliases: z.array(z.object({ alias: z.string().min(1), documented: z.boolean() })),
});

const claimSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  lossLocalDate: calendarDate(),
  zone: z.string().min(1),
  stationAlias: z.string().min(1),
  trigger: z.object({
    variable: z.literal("wind_gust"),
    operator: z.enum(OPERATORS),
    threshold: z.string().regex(/^\d+(\.\d+)?$/),
    unit: z.string().min(1),
    typedBy: z.literal("policyholder"),
  }),
  items: z.array(z.object({
    id: z.string().min(1), label: z.string().min(1), qty: z.number().int().min(1).max(99), priceQuery: z.string().min(1),
  })).max(50),
  deadlines: z.array(z.object({
    id: z.string().min(1), label: z.string().min(1), date: calendarDate(), typedBy: z.literal("policyholder"),
  })).max(20),
});

type Station = z.infer<typeof stationSchema>;
type Claim = z.infer<typeof claimSchema>;

/** Resolved from the repo root, like dist/ in app.ts. */
const FIXTURES = join(process.cwd(), "fixtures", "stormproof") + sep;
const load = <T>(file: string, schema: z.ZodType<T>): T => schema.parse(JSON.parse(readFileSync(`${FIXTURES}${file}`, "utf8")));

let cache: { stations: Station[]; claims: Claim[] } | null = null;
function fixtures() {
  cache ??= { stations: load("stations.json", z.array(stationSchema)), claims: load("claims.json", z.array(claimSchema)) };
  return cache;
}

// ------------------------------------------------------------------ fact types

export interface StationCandidate { id: string; externalId: string; label: string; authority: string }

export interface StationFact {
  id: "station";
  alias: string;
  status: "resolved" | "ambiguous" | "unknown";
  /** True when a person chose between candidates; code never picks. */
  chosenByPerson: boolean;
  resolved: StationCandidate | null;
  candidates: StationCandidate[];
}

export interface StormFact {
  id: "storm";
  status: "measured" | "no_data" | "station_unresolved";
  stationId: string | null;
  window: { startUtc: string; endUtc: string; kind: string; localDate: string; zone: string } | null;
  peakGust: string | null;
  peakGustAtUtc: string | null;
  peakGustLocal: string | null;
  precipTotal: string | null;
  gustUnit: "mph";
  precipUnit: "in";
  usableCount: number;
  excludedCount: number;
  trigger: Claim["trigger"];
  /** Measured peak vs the trigger the policyholder typed; null when it cannot be compared. */
  triggerMet: boolean | null;
  source: { name: string; capturedAt: string; mode: MonidMode } | null;
}

export interface ObservationFact {
  id: string;
  observedAtUtc: string;
  localTime: string;
  windGust: string | null;
  precip: string | null;
  usable: boolean;
  reason: "outside_local_day" | "failed_quality_check" | "missing_value" | null;
}

export interface ItemFact {
  id: string;
  label: string;
  qty: number;
  status: "priced" | "no_offers";
  /** Lowest and highest listed offer times quantity; listed prices, not a valuation. */
  low: string | null;
  high: string | null;
  offerCount: number;
  currency: string;
  capturedAt: string | null;
}

export interface ContentsFact {
  id: "contents";
  /** Null when priced items are in different currencies: they are never summed together. */
  low: string | null;
  high: string | null;
  currency: string;
  pricedCount: number;
  unpricedCount: number;
}

export interface DeadlineFact {
  id: string;
  label: string;
  date: string;
  daysRemaining: number;
  status: "open" | "today" | "passed";
  typedBy: "policyholder";
}

export interface CitationFact { id: "citation"; lines: string[] }

export interface EvidenceFact {
  id: "evidence";
  monidMode: MonidMode;
  synthetic: boolean;
  sources: { name: string; capturedAt: string }[];
}

export interface ClaimFacts {
  claimId: string;
  label: string;
  lossLocalDate: string;
  zone: string;
  station: StationFact;
  storm: StormFact;
  observations: ObservationFact[];
  citation: CitationFact;
  items: ItemFact[];
  contents: ContentsFact;
  deadlines: DeadlineFact[];
  evidence: EvidenceFact;
}

// ------------------------------------------------------------------ tools

export function listClaims(): { id: string; label: string }[] {
  return fixtures().claims.map((c) => ({ id: c.id, label: c.label }));
}

const candidateOf = (s: Station): StationCandidate =>
  ({ id: `station-${s.externalId}`, externalId: s.externalId, label: s.label, authority: s.authority });

/**
 * resolve_station: the desk's alias rule (markets.ts) — only a documented alias
 * with exactly one station resolves. Several matches stay ambiguous until a
 * person chooses one of the candidates; code never chooses.
 */
export function resolveStation(alias: string, choice?: string): StationFact {
  const candidates = fixtures().stations
    .filter((s) => s.aliases.some((a) => a.alias === alias && a.documented))
    .map(candidateOf);
  if (choice !== undefined) {
    const picked = candidates.find((c) => c.externalId === choice);
    if (!picked) throw new Error(`station ${choice} is not a candidate for this address`);
    return { id: "station", alias, status: "resolved", chosenByPerson: candidates.length > 1, resolved: picked, candidates };
  }
  if (candidates.length === 1) {
    return { id: "station", alias, status: "resolved", chosenByPerson: false, resolved: candidates[0]!, candidates };
  }
  return { id: "station", alias, status: candidates.length > 1 ? "ambiguous" : "unknown", chosenByPerson: false, resolved: null, candidates };
}

function localParts(zone: string, at: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

/** observations + evaluate_storm: samples inside the loss date's local day, compared to the typed trigger. */
function measureStorm(claim: Claim, station: StationFact, monid: MonidClient): { storm: StormFact; observations: ObservationFact[] } {
  const base = {
    id: "storm" as const, gustUnit: "mph" as const, precipUnit: "in" as const, trigger: claim.trigger,
    peakGust: null, peakGustAtUtc: null, peakGustLocal: null, precipTotal: null, usableCount: 0, excludedCount: 0,
    triggerMet: null, source: null,
  };
  const win = localDayWindow(claim.zone, claim.lossLocalDate, { type: "civil" });
  const window = win
    ? { startUtc: win.startUtc.toISOString(), endUtc: win.endUtc.toISOString(), kind: win.kind, localDate: claim.lossLocalDate, zone: claim.zone }
    : null;
  if (!station.resolved) return { storm: { ...base, status: "station_unresolved", stationId: null, window }, observations: [] };
  const history = monid.stationHistory(station.resolved.externalId, claim.lossLocalDate);
  if (!history || !win) {
    return { storm: { ...base, status: "no_data", stationId: station.resolved.externalId, window }, observations: [] };
  }
  const sorted = [...history.observations].sort((a, b) => a.obsTimeUtc.localeCompare(b.obsTimeUtc));
  const observations: ObservationFact[] = sorted.map((o, i) => {
    const at = new Date(o.obsTimeUtc);
    const inWindow = at >= win.startUtc && at < win.endUtc;
    const reason = !inWindow ? "outside_local_day" : o.qcStatus !== 1 ? "failed_quality_check" : o.windGustMph === null ? "missing_value" : null;
    return {
      id: `obs-${i + 1}`, observedAtUtc: at.toISOString(), localTime: localParts(claim.zone, at).time,
      windGust: o.windGustMph, precip: o.precipIn, usable: reason === null, reason,
    };
  });
  const usable = observations.filter((o) => o.usable);
  const peakGust = maxDecimal(usable.map((o) => o.windGust!));
  const peak = usable.find((o) => o.windGust !== null && compareDecimal(o.windGust, peakGust ?? "") === 0) ?? null;
  // A usable sample without a precipitation value makes the total unknown, never understated.
  const precipTotal = usable.length && usable.every((o) => o.precip !== null)
    ? usable.reduce((sum, o) => addDecimal(sum, o.precip!), "0") : null;
  const t = claim.trigger;
  const triggerMet = peakGust !== null && t.unit === "mph" ? applyOperator(t.operator as Operator, peakGust, t.threshold) : null;
  return {
    storm: {
      ...base,
      status: usable.length ? "measured" : "no_data",
      stationId: station.resolved.externalId,
      window,
      peakGust,
      peakGustAtUtc: peak?.observedAtUtc ?? null,
      peakGustLocal: peak?.localTime ?? null,
      precipTotal,
      usableCount: usable.length,
      excludedCount: observations.length - usable.length,
      triggerMet,
      source: { name: history.source, capturedAt: history.capturedAt, mode: monid.mode },
    },
    observations,
  };
}

/** Pads an exact decimal string to cents for display; never rounds. */
export function cents(value: string): string {
  const [int, frac = ""] = value.split(".");
  return `${int}.${(frac + "00").slice(0, Math.max(2, frac.length))}`;
}

function times(value: string, qty: number): string {
  let total = "0";
  for (let i = 0; i < qty; i++) total = addDecimal(total, value);
  return total;
}

/** price_item: lowest and highest listed offer for each item, times quantity. */
function priceItems(claim: Claim, monid: MonidClient): { items: ItemFact[]; sources: PriceResult[] } {
  const sources: PriceResult[] = [];
  const items = claim.items.map((item): ItemFact => {
    const result = monid.prices(item.priceQuery);
    if (result) sources.push(result);
    const prices = result?.offers.map((o) => o.price) ?? [];
    const low = prices.reduce<string | null>((m, p) => (m === null || compareDecimal(p, m) === -1 ? p : m), null);
    const high = maxDecimal(prices);
    const priced = low !== null && high !== null;
    return {
      id: item.id, label: item.label, qty: item.qty, status: priced ? "priced" : "no_offers",
      low: priced ? cents(times(low, item.qty)) : null,
      high: priced ? cents(times(high, item.qty)) : null,
      offerCount: prices.length, currency: result?.currency ?? "USD", capturedAt: result?.capturedAt ?? null,
    };
  });
  return { items, sources };
}

function dayNumber(localDate: string): number {
  const [y, m, d] = localDate.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!) / 86_400_000;
}

/** claim_deadlines: only dates the policyholder typed; code counts the days in the claim's zone. */
function deadlines(claim: Claim, clock: Clock): DeadlineFact[] {
  const today = dayNumber(localParts(claim.zone, clock.now()).date);
  return claim.deadlines.map((d) => {
    const daysRemaining = dayNumber(d.date) - today;
    return {
      id: d.id, label: d.label, date: d.date, daysRemaining,
      status: daysRemaining > 0 ? "open" : daysRemaining === 0 ? "today" : "passed", typedBy: d.typedBy,
    };
  });
}

const OPERATOR_WORDS: Record<string, string> = { lt: "below", lte: "at or below", gt: "above", gte: "at or above", eq: "equal to", neq: "not equal to" };

/** A factual note an adjuster can read, built from the facts above. It never says a claim is valid or covered. */
function citation(claim: Claim, station: StationFact, storm: StormFact): CitationFact {
  if (!station.resolved) {
    return { id: "citation", lines: [`The address alias "${station.alias}" matches ${station.candidates.length} stations. No storm figure is shown until a person chooses one.`] };
  }
  const s = storm;
  const lines = [`Station ${station.resolved.externalId} (${station.resolved.label}) for ${claim.lossLocalDate}, local day in ${claim.zone}.`];
  if (s.status === "measured") {
    const rain = s.precipTotal === null ? "precipitation not reported for every usable sample" : `precipitation over usable samples ${s.precipTotal} in`;
    lines.push(`Peak wind gust ${s.peakGust} mph at ${s.peakGustLocal} local time; ${rain}.`);
    lines.push(`Usable samples: ${s.usableCount}. Excluded: ${s.excludedCount} (outside the local day or failed the station quality check).`);
    const t = s.trigger;
    if (s.triggerMet !== null) {
      lines.push(`Trigger as typed by the policyholder: wind gust ${OPERATOR_WORDS[t.operator]} ${t.threshold} ${t.unit}. The measured peak ${s.triggerMet ? "meets" : "does not meet"} it.`);
    }
  } else {
    lines.push("No usable sample is on file for that local day.");
  }
  if (s.source) {
    const how = s.source.mode === "fixture" ? "fixture replay" : "live";
    lines.push(`Source: ${s.source.name} (${how}, captured ${s.source.capturedAt}). This is a measurement record, not a coverage decision.`);
  }
  return { id: "citation", lines };
}

export interface FactOptions {
  clock: Clock;
  monid: MonidClient;
  /** A station the person chose from the candidates; never chosen by code or the model. */
  stationChoice?: string;
}

export function buildClaimFacts(claimId: string, opts: FactOptions): ClaimFacts {
  const claim = fixtures().claims.find((c) => c.id === claimId);
  if (!claim) throw notFound("claim");
  const station = resolveStation(claim.stationAlias, opts.stationChoice);
  const { storm, observations } = measureStorm(claim, station, opts.monid);
  const { items, sources } = priceItems(claim, opts.monid);
  const priced = items.filter((i) => i.status === "priced");
  const currencies = new Set(priced.map((i) => i.currency));
  const oneCurrency = currencies.size <= 1;
  const contents: ContentsFact = {
    id: "contents",
    low: oneCurrency ? cents(priced.reduce((sum, i) => addDecimal(sum, i.low!), "0")) : null,
    high: oneCurrency ? cents(priced.reduce((sum, i) => addDecimal(sum, i.high!), "0")) : null,
    currency: oneCurrency ? (priced[0]?.currency ?? items[0]?.currency ?? "USD") : "mixed",
    pricedCount: priced.length,
    unpricedCount: items.length - priced.length,
  };
  const synthetic = sources.every((s) => s.synthetic) && (storm.source === null || opts.monid.mode === "fixture");
  return {
    claimId: claim.id,
    label: claim.label,
    lossLocalDate: claim.lossLocalDate,
    zone: claim.zone,
    station,
    storm,
    observations,
    citation: citation(claim, station, storm),
    items,
    contents,
    deadlines: deadlines(claim, opts.clock),
    evidence: {
      id: "evidence",
      monidMode: opts.monid.mode,
      synthetic,
      sources: [
        ...(storm.source ? [{ name: storm.source.name, capturedAt: storm.source.capturedAt }] : []),
        ...sources.map((s) => ({ name: s.source, capturedAt: s.capturedAt })),
      ],
    },
  };
}

/**
 * React renderers for the Stormproof vocabulary. The zod props come from
 * src/stormproof/spec.ts, so the browser renders exactly what the server
 * validated. Components receive references only and look every figure up in
 * the facts the server computed (HostFactsContext). The one button, in
 * StationPick, is a host control: the person chooses, never the model.
 */
import { createContext, useContext, type ReactNode } from "react";
import { createLibrary, defineComponent } from "@openuidev/react-lang";
import type { ClaimFacts } from "../../stormproof/facts.ts";
import {
  DESCRIPTIONS, NOTES, TITLES, answerProps, citationNoteProps, contentsTableProps, deadlineListProps, evidenceBadgeProps,
  noteProps, obsTableProps, stationPickProps, stormProofCardProps,
} from "../../stormproof/spec.ts";

export const HostFactsContext = createContext<ClaimFacts | null>(null);
/** Host-owned controls. Generated screens have no actions of their own. */
export const HostControlsContext = createContext<{ chooseStation: (externalId: string) => void } | null>(null);

const money = (value: string | null, ccy: string) => (value === null ? "unpriced" : `${ccy} ${value}`);
const OPERATOR_WORDS: Record<string, string> = { lt: "below", lte: "at or below", gt: "above", gte: "at or above", eq: "equal to", neq: "not equal to" };
const REASONS: Record<string, string> = {
  outside_local_day: "outside the local day", failed_quality_check: "failed the station quality check", missing_value: "no gust value",
};

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="ask-block" role="region" aria-label={label}>
      <h4>{label}</h4>
      {children}
    </section>
  );
}

const Answer = defineComponent({
  name: "Answer", description: DESCRIPTIONS.Answer, props: answerProps,
  component: function AnswerView({ props, renderNode }) {
    return <div className="ask-answer"><h3>{TITLES[props.title]}</h3>{renderNode(props.blocks)}</div>;
  },
});

const Note = defineComponent({
  name: "Note", description: DESCRIPTIONS.Note, props: noteProps,
  component: function NoteView({ props }) {
    const note = NOTES[props.kind];
    return <p className={`ask-note tone-${note.tone}`}>{note.text}</p>;
  },
});

const StormProofCard = defineComponent({
  name: "StormProofCard", description: DESCRIPTIONS.StormProofCard, props: stormProofCardProps,
  component: function StormProofCardView() {
    const f = useContext(HostFactsContext);
    if (!f) return null;
    const s = f.storm;
    const t = s.trigger;
    return (
      <Block label="Storm proof">
        <dl className="kv">
          <dt>Station</dt><dd>{f.station.resolved ? `${f.station.resolved.externalId} (${f.station.resolved.label})` : "not resolved"}{f.station.chosenByPerson ? ", chosen by you" : ""}</dd>
          <dt>Local day</dt><dd>{s.window ? `${s.window.localDate}, ${s.window.zone} (${s.window.startUtc} to ${s.window.endUtc})` : "unavailable"}</dd>
          {s.status === "measured" ? (
            <>
              <dt>Peak wind gust</dt><dd>{`${s.peakGust} mph`}</dd>
              <dt>Peak at</dt><dd>{`${s.peakGustLocal} local time`}</dd>
              <dt>Precipitation</dt><dd>{s.precipTotal === null ? "not available for every usable sample" : `${s.precipTotal} in over usable samples`}</dd>
              <dt>Samples</dt><dd>{`${s.usableCount} usable, ${s.excludedCount} excluded`}</dd>
            </>
          ) : <><dt>Measurement</dt><dd>No usable reading on file for that local day.</dd></>}
          <dt>Your trigger</dt>
          <dd>
            {`Wind gust ${OPERATOR_WORDS[t.operator]} ${t.threshold} ${t.unit} (typed by you). `}
            {s.triggerMet === null ? "Not compared." : s.triggerMet ? "The measured peak meets it." : "The measured peak does not meet it."}
          </dd>
        </dl>
        <p className="muted">A measurement, not a coverage decision.</p>
      </Block>
    );
  },
});

const ObsTable = defineComponent({
  name: "ObsTable", description: DESCRIPTIONS.ObsTable, props: obsTableProps,
  component: function ObsTableView({ props }) {
    const f = useContext(HostFactsContext);
    if (!f) return null;
    const rows = props.obsIds.map((id) => f.observations.find((o) => o.id === id)).filter((o) => o !== undefined);
    return (
      <Block label="Station captures">
        <table>
          <thead><tr><th>UTC</th><th>Local</th><th>Gust (mph)</th><th>Precip (in)</th><th>Counts?</th></tr></thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <td>{o.observedAtUtc}</td><td>{o.localTime}</td><td>{o.windGust ?? "-"}</td><td>{o.precip ?? "-"}</td>
                <td>{o.usable ? "yes" : `no: ${REASONS[o.reason ?? ""] ?? o.reason}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Block>
    );
  },
});

const CitationNote = defineComponent({
  name: "CitationNote", description: DESCRIPTIONS.CitationNote, props: citationNoteProps,
  component: function CitationNoteView() {
    const f = useContext(HostFactsContext);
    if (!f) return null;
    return <Block label="Proof note">{f.citation.lines.map((line, i) => <p key={i}>{line}</p>)}</Block>;
  },
});

const StationPick = defineComponent({
  name: "StationPick", description: DESCRIPTIONS.StationPick, props: stationPickProps,
  component: function StationPickView({ props }) {
    const f = useContext(HostFactsContext);
    const controls = useContext(HostControlsContext);
    if (!f) return null;
    const candidates = props.candidateIds.map((id) => f.station.candidates.find((c) => c.id === id)).filter((c) => c !== undefined);
    return (
      <Block label="Choose your station">
        <p>{`The address "${f.station.alias}" matches ${candidates.length} stations. The desk will not pick one for you.`}</p>
        <ul className="pick">
          {candidates.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => controls?.chooseStation(c.externalId)}>{`${c.label} (${c.externalId})`}</button>
            </li>
          ))}
        </ul>
      </Block>
    );
  },
});

const ContentsTable = defineComponent({
  name: "ContentsTable", description: DESCRIPTIONS.ContentsTable, props: contentsTableProps,
  component: function ContentsTableView({ props }) {
    const f = useContext(HostFactsContext);
    if (!f) return null;
    const rows = props.itemIds.map((id) => f.items.find((i) => i.id === id)).filter((i) => i !== undefined);
    const c = f.contents;
    return (
      <Block label="Contents replacement offers">
        <table>
          <thead><tr><th>Item</th><th>Qty</th><th>Lowest offer</th><th>Highest offer</th><th>Offers</th></tr></thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id}>
                <td>{i.label}</td><td>{i.qty}</td>
                <td>{i.status === "priced" ? money(i.low, i.currency) : "no offers"}</td>
                <td>{i.status === "priced" ? money(i.high, i.currency) : "no offers"}</td>
                <td>{i.offerCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>{c.low === null || c.high === null
          ? `Offers are in more than one currency, so no total is shown (${c.pricedCount} priced, ${c.unpricedCount} unpriced).`
          : `Listed total: ${money(c.low, c.currency)} to ${money(c.high, c.currency)} (${c.pricedCount} priced, ${c.unpricedCount} unpriced).`}</p>
        <p className="muted">Listed replacement prices, not a valuation.</p>
      </Block>
    );
  },
});

const DeadlineList = defineComponent({
  name: "DeadlineList", description: DESCRIPTIONS.DeadlineList, props: deadlineListProps,
  component: function DeadlineListView({ props }) {
    const f = useContext(HostFactsContext);
    if (!f) return null;
    const rows = props.deadlineIds.map((id) => f.deadlines.find((d) => d.id === id)).filter((d) => d !== undefined);
    const left = (n: number) => (n > 0 ? `${n} days left` : n === 0 ? "today" : `passed ${-n} days ago`);
    return (
      <Block label="Dates you entered">
        <ul>{rows.map((d) => <li key={d.id}>{`${d.label}: ${d.date} (${left(d.daysRemaining)})`}</li>)}</ul>
        <p className="muted">Only dates you typed. The desk does not know your policy deadlines.</p>
      </Block>
    );
  },
});

const EvidenceBadge = defineComponent({
  name: "EvidenceBadge", description: DESCRIPTIONS.EvidenceBadge, props: evidenceBadgeProps,
  component: function EvidenceBadgeView() {
    const f = useContext(HostFactsContext);
    if (!f) return null;
    const e = f.evidence;
    return (
      <section className="ask-badge" role="region" aria-label="Evidence source">
        <strong>{e.monidMode === "fixture" ? "Fixture replay" : "Monid"}</strong>
        {e.synthetic ? " · synthetic data" : ""}
        <ul>{e.sources.map((s, i) => <li key={i}>{`${s.name}, captured ${s.capturedAt}`}</li>)}</ul>
      </section>
    );
  },
});

export const stormLibrary = createLibrary({
  root: "Answer",
  components: [Answer, Note, StormProofCard, ObsTable, CitationNote, StationPick, ContentsTable, DeadlineList, EvidenceBadge],
});

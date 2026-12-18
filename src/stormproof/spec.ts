/**
 * The Stormproof "Ask the claim" OpenUI vocabulary, without renderers. The
 * server (prompt, parser, validator) and the browser library import this one
 * file, so the model, the validator and the page share one set of components.
 *
 * Every prop is a reference into facts the desk computed. No prop can carry a
 * gust, a price, a date or a day count, so the model cannot state one. The
 * model writes no prose either: titles and notes are keys into sentences the
 * desk owns. There are no actions: a generated screen cannot submit, pay,
 * file or pick.
 */
import { createLibrary, defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";

export const MAX_BLOCKS = 6;

/** Every sentence a Note can show. The model picks a key; the desk owns the words. */
export const NOTES = {
  measurements_only: { tone: "info", text: "These are station measurements for your local day. They do not decide coverage." },
  no_reading: { tone: "warn", text: "No usable station reading is on file for that local day." },
  unknown_station: { tone: "warn", text: "This address has no documented station, so no storm figure is shown." },
  pick_station: { tone: "warn", text: "This address matches several stations. Choose yours; the desk never picks a station for you." },
  proof_scope: { tone: "info", text: "This note records measurements and their source only. It does not decide coverage." },
  listed_not_valuation: { tone: "info", text: "These are listed replacement offers, not a valuation. Items without offers stay unpriced." },
  typed_dates_only: { tone: "info", text: "Only dates you typed are shown. Check them against your policy wording." },
  no_dates: { tone: "warn", text: "You have not entered any dates. The desk does not know your policy deadlines." },
  ask_hint: { tone: "info", text: "Ask whether the storm hit, for the proof note, what your contents are worth, or which dates you entered." },
} as const;
export type NoteKind = keyof typeof NOTES;
export const NOTE_KINDS = Object.keys(NOTES) as [NoteKind, ...NoteKind[]];

/** Every heading an Answer can show, by key. */
export const TITLES = {
  storm: "Storm at your station on the loss date",
  proof: "Proof note for the adjuster",
  contents: "Replacement offers for your contents",
  deadlines: "Dates you entered",
  overview: "Your claim at a glance",
} as const;
export type TitleKey = keyof typeof TITLES;
export const TITLE_KEYS = Object.keys(TITLES) as [TitleKey, ...TitleKey[]];

export const noteProps = z.object({
  kind: z.enum(NOTE_KINDS).describe(`One of: ${NOTE_KINDS.join(", ")}. The desk shows its own sentence for the key.`),
});
export const stormProofCardProps = z.object({ stormId: z.string().describe("The storm reference from the request") });
export const obsTableProps = z.object({ obsIds: z.array(z.string()).describe("Every observation reference, in the order given") });
export const citationNoteProps = z.object({ citationId: z.string().describe("The citation reference from the request") });
export const stationPickProps = z.object({ candidateIds: z.array(z.string()).describe("Every station candidate reference, in the order given") });
export const contentsTableProps = z.object({ itemIds: z.array(z.string()).describe("Every contents item reference, in the order given") });
export const deadlineListProps = z.object({ deadlineIds: z.array(z.string()).describe("Every deadline reference, in the order given") });
export const evidenceBadgeProps = z.object({ evidenceId: z.string().describe("The evidence reference from the request") });

export const DESCRIPTIONS = {
  Answer: "The single root of an answer screen. Holds one to six blocks, the most useful first, and always an EvidenceBadge.",
  Note: "A fixed sentence the desk owns, chosen by key: what matters now for this answer.",
  StormProofCard: "The measured storm at the resolved station for the loss date's local day: peak gust, precipitation, and the policyholder's typed trigger. The desk supplies every figure.",
  ObsTable: "Every station capture for that day, with the reason each excluded one does not count.",
  CitationNote: "A factual note an adjuster can read: station, window, measurements and source time. It does not decide coverage.",
  StationPick: "Shown when an address matches more than one station. The person chooses; the desk and the model never choose.",
  ContentsTable: "Each damaged item with the lowest and highest listed replacement offer, and the totals. Listed prices, not a valuation.",
  DeadlineList: "Only the dates the policyholder typed, with days remaining. The desk does not know policy deadlines.",
  EvidenceBadge: "Where the data came from and when it was captured, and whether it is a fixture replay or live.",
} as const;

const def = <P extends z.ZodObject>(name: keyof typeof DESCRIPTIONS, props: P) =>
  defineComponent({ name, description: DESCRIPTIONS[name], props, component: null });

const NoteSpec = def("Note", noteProps);
const StormProofCardSpec = def("StormProofCard", stormProofCardProps);
const ObsTableSpec = def("ObsTable", obsTableProps);
const CitationNoteSpec = def("CitationNote", citationNoteProps);
const StationPickSpec = def("StationPick", stationPickProps);
const ContentsTableSpec = def("ContentsTable", contentsTableProps);
const DeadlineListSpec = def("DeadlineList", deadlineListProps);
const EvidenceBadgeSpec = def("EvidenceBadge", evidenceBadgeProps);

export const answerProps = z.object({
  title: z.enum(TITLE_KEYS).describe(`One of: ${TITLE_KEYS.join(", ")}. The desk shows its own heading for the key.`),
  blocks: z
    .array(z.union([
      NoteSpec.ref, StormProofCardSpec.ref, ObsTableSpec.ref, CitationNoteSpec.ref,
      StationPickSpec.ref, ContentsTableSpec.ref, DeadlineListSpec.ref, EvidenceBadgeSpec.ref,
    ]))
    .describe("One to six blocks in reading order, at most one of each component, always including EvidenceBadge"),
});

const AnswerSpec = def("Answer", answerProps);

export const COMPONENT_NAMES = [
  "Answer", "Note", "StormProofCard", "ObsTable", "CitationNote", "StationPick", "ContentsTable", "DeadlineList", "EvidenceBadge",
] as const;
export type ComponentName = (typeof COMPONENT_NAMES)[number];

/** Renderer-free library: system prompt and JSON schema for the parser. */
export const askSpec = createLibrary({
  root: "Answer",
  components: [
    AnswerSpec, NoteSpec, StormProofCardSpec, ObsTableSpec, CitationNoteSpec,
    StationPickSpec, ContentsTableSpec, DeadlineListSpec, EvidenceBadgeSpec,
  ],
});

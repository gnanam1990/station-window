/**
 * The Stormproof "Ask the claim" OpenUI vocabulary, without renderers. The
 * server (prompt, parser, validator) and the browser library import this one
 * file, so the model, the validator and the page share one set of components.
 *
 * Every prop is a reference into facts the desk computed. No prop can carry a
 * gust, a price, a date or a day count, so the model cannot state one. There
 * are no actions: a generated screen cannot submit, pay, file or pick.
 */
import { createLibrary, defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";

export const NOTE_TONES = ["info", "warn"] as const;
export type NoteTone = (typeof NOTE_TONES)[number];
export const MAX_BLOCKS = 6;
export const MAX_NOTE_CHARS = 180;
export const MAX_TITLE_CHARS = 80;

export const noteProps = z.object({
  text: z.string().describe("One plain sentence, at most 180 characters, with no digits, amounts, dates, names or links"),
  tone: z.enum(NOTE_TONES).optional().describe("info or warn"),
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
  Note: "One short sentence on what matters now. Never repeats or computes figures and never gives safety advice.",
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
  title: z.string().describe("A short heading with no digits, amounts, dates or names"),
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

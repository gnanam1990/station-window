/** Regenerates fixtures/replay/*.oui from the code-built programs for claim-demo-1 (fixture Monid). */
import { writeFileSync } from "node:fs";
import { FrozenClock } from "../src/core/clock.ts";
import { buildClaimFacts } from "../src/stormproof/facts.ts";
import { createMonidClient } from "../src/stormproof/monid.ts";
import { replayProgram } from "../src/stormproof/program.ts";

const facts = buildClaimFacts("claim-demo-1", { clock: new FrozenClock(new Date("2026-06-12T15:00:00Z")), monid: createMonidClient("fixture") });
for (const intent of ["storm", "proof", "contents", "deadlines"] as const) {
  writeFileSync(new URL(`../fixtures/replay/${intent}.oui`, import.meta.url), `${replayProgram(intent, facts)}\n`);
}

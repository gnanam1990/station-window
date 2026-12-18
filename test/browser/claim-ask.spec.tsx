// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FrozenClock } from "../../src/core/clock.ts";
import { runAsk } from "../../src/stormproof/ask.ts";
import { buildClaimFacts, listClaims } from "../../src/stormproof/facts.ts";
import { createMonidClient } from "../../src/stormproof/monid.ts";
import { ApiClient } from "../../src/web/api.ts";
import { ClaimAsk, type AskFn } from "../../src/web/stormproof/ClaimAsk.tsx";

const clock = new FrozenClock(new Date("2026-06-12T15:00:00Z"));
const monid = createMonidClient("fixture");
const calls: { claimId: string; stationChoice?: string }[] = [];

/** The real server run, in process: same facts, same program, same validator. */
const ask: AskFn = (claimId, body, signal) => {
  calls.push({ claimId, stationChoice: body.stationChoice });
  const facts = buildClaimFacts(claimId, { clock, monid, stationChoice: body.stationChoice });
  return runAsk({ question: body.question, facts, signal });
};

const client = new ApiClient(async ({ path }) => {
  if (path === "/api/claims") return { status: 200, body: { items: listClaims(), monidMode: "fixture", generation: "replay" } };
  return { status: 404, body: {} };
});

afterEach(() => { cleanup(); calls.length = 0; });

describe("ClaimAsk (OpenUI answer screens)", () => {
  it("renders the storm screen from facts, with the source time and replay labels", async () => {
    render(<ClaimAsk client={client} claimId="claim-demo-1" onError={() => {}} ask={ask} />);
    await userEvent.click(await screen.findByRole("button", { name: "Did the storm hit my house on 9 June?" }));
    const card = await screen.findByRole("region", { name: "Storm proof" });
    expect(within(card).getByText("64 mph")).toBeTruthy();
    expect(within(card).getByText(/15:25/)).toBeTruthy();
    expect(within(card).getByText(/at or above 58 mph/)).toBeTruthy();
    const badge = screen.getByRole("region", { name: "Evidence source" });
    expect(badge.textContent).toMatch(/Fixture replay/);
    expect(badge.textContent).toMatch(/2026-06-10T14:05:00Z/);
    expect(badge.textContent).not.toMatch(/\blive\b/i);
    expect(screen.getByTestId("screen-mode").textContent).toMatch(/replay/i);
  });

  it("answers four questions with four different screens", async () => {
    render(<ClaimAsk client={client} claimId="claim-demo-1" onError={() => {}} ask={ask} />);
    await userEvent.click(await screen.findByRole("button", { name: "What is my ruined contents list worth?" }));
    const contents = await screen.findByRole("region", { name: "Contents replacement offers" });
    expect(within(contents).getByText(/USD 2776\.50 to USD 3273\.49/)).toBeTruthy();
    expect(within(contents).getAllByText("no offers")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "What dates do I need to hit?" }));
    const dates = await screen.findByRole("region", { name: "Dates you entered" });
    expect(within(dates).getByText(/11 days left/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show the proof note for the adjuster" }));
    const note = await screen.findByRole("region", { name: "Proof note" });
    expect(note.textContent).toMatch(/not a coverage decision/);
  });

  it("lets the person choose an ambiguous station; the screen never picks", async () => {
    render(<ClaimAsk client={client} claimId="claim-demo-2" onError={() => {}} ask={ask} />);
    await userEvent.click(await screen.findByRole("button", { name: "Did the storm hit my house on 9 June?" }));
    const pick = await screen.findByRole("region", { name: "Choose your station" });
    expect(screen.queryByRole("region", { name: "Storm proof" })).toBeNull();
    expect(calls.at(-1)?.stationChoice).toBeUndefined();
    await userEvent.click(within(pick).getByRole("button", { name: /Riverside South/ }));
    const card = await screen.findByRole("region", { name: "Storm proof" });
    expect(calls.at(-1)?.stationChoice).toBe("SYN-WU-RIV02");
    expect(within(card).getByText("41 mph")).toBeTruthy();
    expect(within(card).getByText(/does not meet/)).toBeTruthy();
  });

  it("recovers when the stream ends without a done event", async () => {
    const errors: unknown[] = [];
    const cut: AskFn = async function* (claimId, body, signal) {
      for await (const e of ask(claimId, body, signal)) {
        if (e.event === "done") return;
        yield e;
      }
    };
    render(<ClaimAsk client={client} claimId="claim-demo-1" onError={(e) => errors.push(e)} ask={cut} />);
    const button = await screen.findByRole("button", { name: "Did the storm hit my house on 9 June?" });
    await userEvent.click(button);
    await waitFor(() => expect(errors).toHaveLength(1));
    expect(String(errors[0])).toMatch(/ended early/);
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps a station choice only once the re-ask succeeds", async () => {
    const failing: AskFn = async function* (claimId, body, signal) {
      if (body.stationChoice) throw new Error("station_not_candidate");
      yield* ask(claimId, body, signal);
    };
    render(<ClaimAsk client={client} claimId="claim-demo-2" onError={() => {}} ask={failing} />);
    await userEvent.click(await screen.findByRole("button", { name: "Did the storm hit my house on 9 June?" }));
    const pick = await screen.findByRole("region", { name: "Choose your station" });
    await userEvent.click(within(pick).getByRole("button", { name: /Riverside South/ }));
    await waitFor(() => expect(screen.queryByText(/station chosen by you/)).toBeNull());
  });
});

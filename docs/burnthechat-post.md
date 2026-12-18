# Burn The Chat post draft: Stormproof

> Draft only. Not posted. Fill in the placeholders before posting.

**Name:** Stormproof

**One-liner:** Ask about your storm claim and get the evidence screen, not a
chat reply: station-measured gusts for your exact local day, a citable proof
note, replacement offers for what was ruined, and the dates you entered. Every
number is computed by code, and the model only arranges the screen.

**Track:** Application (with Monid data, currently fixture-only)

**Repo:** https://github.com/gnanam1990/station-window

**Video:** [VIDEO LINK]

**Teammates:** [TEAMMATES: name and tag, or "solo"]

## 1-minute video script

- **0–5 s:** "After a storm, a claim needs proof that the wind really hit your
  address that day, and chat answers with made-up numbers don't help."
- **5–20 s:** Click "Did the storm hit my house on 9 June?" The storm card
  streams in: peak gust 64 mph at 15:25 local, three usable samples, and the
  71 mph reading, excluded because it failed the quality check. The typed 58 mph
  trigger is met.
- **20–30 s:** Click "Show the proof note for the adjuster." A citation note
  appears with station, window, source and capture time.
- **30–40 s:** Click "What is my ruined contents list worth?" A contents table
  shows the listed offers' range; the rug stays unpriced.
- **40–45 s:** Click "What dates do I need to hit?" Only the dates you typed
  appear, with days left.
- **45–55 s:** Guardrail. Switch to the Riverside claim: the address matches
  two stations, so a Station pick appears. Choosing South shows 41 mph, which
  does not meet the trigger. The model never picks the station. Point at the
  badge: "Fixture replay · synthetic data", with the capture time.
- **55–60 s:** "Stormproof on station-window: OpenUI picks and orders the
  screen; the desk computes every figure." Show the repo link.

## Honest notes for the post

- All data in the demo is synthetic. The Monid integration runs on committed
  fixture responses, and live Monid calls are switched off until approved.
- Live Thesys generation is supported but the demo uses replay mode.

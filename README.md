# BUGPRINT

**Every bug has a fingerprint. Capture it. Compare it. Reproduce it.**

BUGPRINT captures a web app bug as a privacy-safe capsule, lines the failing run up against a matching successful run to find the exact point where they diverged, and turns the capsule into a Playwright test that fails the same way on the developer's machine.

A web app for **Chrome**. Apache-2.0 licensed.

- Hosted demo: **https://bugprint-ee419.web.app** (console) · **https://bugprint-ee419.web.app/shop/** (demo shop with planted bugs; its API runs in a Service Worker)
- Comparator GIF: _added with the demo video_

## The problem

A tester writes "checkout sometimes freezes, I clicked twice". The developer clicks once and it works. Hours go into guessing, because the report does not say what was different about the failing run, and nothing turns it into something the developer can run.

Existing tools help with parts of this, fairly stated: **Jam** records a session and writes AI repro steps; **Sentry** (with Seer) groups errors and explains or drafts fixes from stack traces and traces; **Firebase Crashlytics** reports web crashes. None of them (a) shows where a failing run **diverged from a run that worked**, (b) hands the developer **a test that fails the same way**, or (c) keeps raw session data **on the user's device** until a person approves a redacted version. That is what BUGPRINT adds.

## How it works

```
capture (browser, always on, local) → capsule (redacted on device, approved by the reporter)
  → compare (alignment with a matched successful run, numbered facts)
  → investigate (AI explains the facts, citing them)
  → reproduce (generated Playwright test: REPRODUCED / NOT REPRODUCED)
```

1. **Capture.** The SDK records allowlisted events in a rolling buffer in the browser's IndexedDB: clicks (selectors, accessible names), input *lengths*, navigation, requests (method, path pattern, status, timing; bodies only for allowlisted endpoints; GraphQL operation names), console errors, marks, outcomes. Nothing leaves the browser.
2. **Report.** On an uncaught error, or via "Report a bug", the reporter panel builds a capsule: deterministic redaction, the **matched successful run** found automatically in this browser's history, and numbered steps written by **Gemini Nano on the device**. The reporter sees exactly what will be shared, and approves.
3. **Compare.** The console aligns the two runs (Needleman–Wunsch over event signatures) and emits numbered facts — `MATCH`, `ONLY_FAILING`, `STATUS_DIFF`, `ORDER`, `CONCURRENCY`, `STUCK`, `STATE_DIFF`, `TIMING` — and the **first divergence**, shown in the Run Comparator.
4. **Investigate.** Cloud Gemini reads the facts and a compact diff and returns ranked hypotheses. Every hypothesis must cite fact IDs; ones citing unknown IDs are dropped by code and counted.
5. **Reproduce.** `bugprint repro capsule.json --base-url http://localhost:5173 --runs 5` generates a Playwright test that replays recorded responses (redacted, format-preserving) with recorded latency and replays the actions with the recorded gaps — which is what reproduces timing bugs like a double click. It prints `REPRODUCED k/n` or `NOT REPRODUCED` with the reason. `--mode regression` turns it into a regression test.

## How Firebase AI Logic hybrid inference is used

Every model call goes through Firebase AI Logic (`firebase/ai`, JS SDK 13.4). The UI shows where each result ran, read from `response.inferenceSource` (values `on_device` / `in_cloud`, compared against the SDK's exported `InferenceSource` constants; never guessed).

| Task | Input | Mode | Why | Fallback | Code |
|---|---|---|---|---|---|
| Incident Interpreter (reporter panel): numbered steps, failure class, one question | redacted failing run, **before** the reporter approves sharing | `ONLY_ON_DEVICE` | not-yet-approved data must not leave the device | template steps from events; never cloud (tested) | `packages/ai/src/interpreter.ts` |
| Console triage: title + failure class | approved capsule summary | `PREFER_ON_DEVICE` | cheap, frequent, small input | cloud | `packages/ai/src/assist.ts` (`triageIncident`) |
| Cross-Execution Reasoner: ranked hypotheses citing facts | approved facts + compact diff | `PREFER_IN_CLOUD` | needs the larger model and context | offline: `ONLY_ON_DEVICE` with the facts only, labelled "device, reduced context" | `packages/ai/src/reasoner.ts` |
| Test narration + suggested regression assertion | generated test + facts | `PREFER_IN_CLOUD` | quality of explanation | on device | `packages/ai/src/assist.ts` (`narrateTest`) |

All four return JSON and are validated at runtime (cloud: `responseSchema`; device triage: `responseConstraint`; the reporter-panel interpreter asks for JSON in the prompt without a constraint, because constrained output was far slower in Chrome 158, see `docs/DECISIONS.md`): unknown failure classes are rejected; hypotheses citing fact IDs the engine did not produce are dropped; a suggested regression assertion must name an outcome or mark that exists in the successful run. AI interprets evidence; code produces it.

Other Firebase services: **Auth** (Google sign-in for the console), **Firestore** (workspaces, incidents, chunked gzip capsules; members-only rules plus a create-only ingest key for reporters; `firestore.rules`, tested in the emulator), **Remote Config** (cloud model, match threshold, alignment costs, compression limit, buffer size; `packages/ai/src/config.ts`), **App Check** (reCAPTCHA Enterprise; debug token only in local dev), **Hosting** (console and demo shop).

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Reporter's browser (Chrome)"]
    SDK["@bugprint/sdk\ncapture + IndexedDB buffer"] --> Core1["@bugprint/core\nredaction · matching · capsule"]
    Core1 --> Panel["Reporter panel"]
    Panel -- ONLY_ON_DEVICE --> Nano["Gemini Nano\n(Firebase AI Logic)"]
  end
  Panel -- "Approve & share\n(redacted capsule only)" --> FS[(Firestore)]
  subgraph Console["Developer console"]
    FS --> Cmp["Run Comparator\n(alignment · facts)"]
    Cmp -- PREFER_IN_CLOUD --> Gem["Gemini (cloud)\nvia Firebase AI Logic"]
    Cmp --> Gen["@bugprint/repro\nPlaywright generator"]
  end
  Gen --> CLI["bugprint repro\nREPRODUCED k/n"]
  RC[Remote Config] -.-> SDK & Cmp
  AC[App Check] -.-> FS & Gem
```

```
packages/core    capsule schema, redaction, run matching, alignment, facts (pure TS)
packages/sdk     capture, IndexedDB buffer, reporter panel, Firestore ingest
packages/ai      Firebase AI Logic: interpreter, reasoner, triage, narration, Remote Config, App Check
packages/repro   Playwright test generator + bugprint CLI
apps/console     developer console (React, Framer Motion, custom SVG comparator)
apps/demo-shop   instrumented shop with PLANTED bugs
apps/demo-api    the shop's API (Express locally; a Service Worker on the hosted demo)
eval/            scenario runner, redaction corpus, results
```

## Privacy

- **Captured:** selectors and accessible names of clicked controls, input field + value *length*, route patterns (ids replaced), request method/path pattern/status/timing, GraphQL operation names, console errors (message, file:line), app marks/outcomes, and only the state keys and request bodies the integrating developer allowlists.
- **Never captured:** input values, page text, cookies, storage, request headers, non-allowlisted bodies, GraphQL variables.
- **Redaction (deterministic, before anything is stored, shown, sent to a model or shared):** denylisted keys (password, token, card, cvv, email, phone, address, name, dob, otp, upi, aadhaar, pan, iban, account…) become format-preserving fakes (`4242 4242 4242 4242`, `user1@example.test`, `+10000000001`) so replayed responses still work; a regex pass over every string catches emails, phones, Luhn-valid cards, JWTs, bearer tokens, long hex/base64 secrets, IBAN and Indian ID formats; string identifiers become salted per-capsule hashes (equality survives, values do not; the salt is never stored). Each capsule carries a redaction report.
- **What leaves the device and when:** nothing until the reporter presses *Approve & share*; then only the redacted capsule they were shown. Before approval the only AI call is on the device (`ONLY_ON_DEVICE`). The browser test `eval/reporter.spec.ts` asserts no Firestore or AI request happens before Approve.

## Evaluation (as measured)

`pnpm eval` drives the demo shop in Chromium: for each planted scenario it runs a successful script and a failing script in one browser, builds the capsule, and checks it. Run on 2026-11-18, 10 runs per scenario, one repro run per capsule, 40.8 minutes (`eval/results.json`):

| # | Scenario (**planted**) | Matched successful run | First divergence as expected | Repro: REPRODUCED | Fixed build: NOT REPRODUCED |
|---|---|---|---|---|---|
| 1 | Double pay | 10/10 | 9/10 | 10/10 | 10/10 |
| 2 | Expired session token | 10/10 | 10/10 | 10/10 | **0/10** |
| 3 | Server error on one product | 10/10 | 10/10 | 10/10 | 10/10 |
| 4 | Stale total (click during repricing) | 10/10 | 10/10 | 10/10 | 10/10 |
| 5 | Payment timeout and retry | 10/10 | 10/10 | 10/10 | 10/10 |

- **Redaction:** 0 leaks in the seeded corpus (5 fixtures); 0 typed values (name, email, card) or reporter-note email found in 50 capsules.
- **Miss, scenario 1 run 7:** the scripted user clicked *Cart* before the add-to-cart response arrived; the engine reported that (real) ordering difference as the first divergence, earlier than the planted double click.
- **Miss, scenario 2 fixed build:** for an HTTP-status failure the generated test replays the recorded 401 itself, so it shows the app takes the same path into the failing request but cannot tell whether the app then recovers. The fixed build therefore also "reproduces". Regression mode for such capsules refuses to pass without an expected-behaviour assertion.
### Hybrid AI, measured live

**Cloud** (`eval/cloud/results.json`, 2026-11-22, `gemini-3.5-flash-lite` through Firebase AI Logic with App Check, run from `apps/console/cloud.html`). The 5 planted capsules plus the Vendure capsule, one call per task. All 18 calls reported `in_cloud` from the SDK, and no hypothesis was dropped for citing an unknown fact.

| Task | Calls | Median | Range |
|---|---|---|---|
| Triage (title + failure class) | 6 | 2.5 s | 1.5–6.1 s |
| Investigate (cited hypotheses) | 6 | 5.3 s | 1.9–6.5 s |
| Narrate the generated test | 6 | 3.5 s | 2.5–7.3 s |

**Gemini Nano on the device** (`eval/nano/`, Chrome 157 on the author's laptop, 16 GB RAM, `ONLY_ON_DEVICE` through Firebase AI Logic, run from `apps/console/nano.html`). The 5 planted capsules, 3 calls each, in three rounds as we fixed what each round showed. All 45 calls reported `on_device`. Scores below are from [`eval/nano/rescore.ts`](eval/nano/rescore.ts), which re-checks the saved outputs without calling a model:

| Round | What changed | Actions in the steps | Repeat click right | Failure class right |
|---|---|---|---|---|
| 1 | — | 48/78 | 11/15 | 10/15 |
| 2 | the prompt lines carry control labels and typed-into fields | 76/78 | 9/15 | 9/15 |
| 3 | the prompt lines state "again +82ms"; explicit wording rules | 78/78 | 8/15 | 4/15 |
| 3, after the grounding checks | code checks repeats and sets the class | **78/78** | **15/15** | **15/15** |

- Nano reliably lists what the person did. It does not reliably follow rules about facts: in round 3 it claimed a repeated click that never happened in 6 of 15 answers, wrote "820 ms" for 82 ms once, and ignored the class rule. So those two facts now come from code (`packages/ai/src/ground.ts`): a "twice" step the log does not show is removed, a wrong gap is corrected, "Wait" steps are dropped, and the failure class is computed from the events. Every change is listed in the result's `corrections`, and the model's own output is kept beside it.
- Latency in round 3: 1.2–4.4 s per call, median 3.5 s. The **first call of a session** took **273 s** in round 3 and **587 s** in round 2 while the model loaded with under 2 GB of RAM free. Expect the first report after a browser start to be slow on a busy 16 GB machine.
- The scoring is a keyword check against the scripted actions; the raw steps are in the result files to read.

## Real open-source bug

[vendurehq/vendure#5707](https://github.com/vendurehq/vendure/issues/5707): double-clicking **Create** in the Vendure dashboard creates the entity twice (GPLv3; still open, no upstream fix, at the time of the study). With the BUGPRINT SDK added to the dashboard (three lines, [`eval/real-bug/vendure-sdk.patch`](eval/real-bug/vendure-sdk.patch)), a double click created two collections. The capsule matched an earlier successful run (similarity 0.85), and the first divergence was "the failing run clicks Create again 196 ms later", with both `CreateCollection` mutations in flight together.

| Vendure master `71a77cc` | Result |
|---|---|
| bug present | **REPRODUCED 3/3**, then **5/5** |
| with the fix the issue describes (applied by us, not upstream) | **NOT REPRODUCED 0/3**; regression test **PASSED 3/3** |

Full write-up, the capsule and both patches: [`eval/real-bug/`](eval/real-bug/README.md). The study also exposed a generator bug, now fixed and tested.

## Planted demo scenarios

The demo shop's bugs are **planted** on purpose to generate real browser events; the events are genuine, the bugs are deliberate. Switch them with URL flags (`?bug=N`, `?fixed=1`):

| URL | Planted bug | Trigger |
|---|---|---|
| `/#/` | 1. Double pay | double-click **Pay**: checkout stays on "Processing payment…" |
| `/?bug=2#/` | 2. Expired session | add an item, wait 9 s, open the cart: it shows empty |
| `/?bug=3#/` | 3. Server error | add the Desk Lamp: no message, wrong cart count |
| `/?bug=4#/` | 4. Stale total | at checkout press **+** then **Pay** straight away: 422 |
| `/?bug=5#/` | 5. Timeout | pay: the client times out at 10 s and retries |

## Known limits

- Browser only: no backend tracing or server logs.
- Replay uses recorded responses; requests recorded without a body pass through to your local server, so the developer's local data must allow the flow. Requests answered by a Service Worker are not intercepted by Playwright.
- HTTP-status signatures replay the status themselves (see the eval miss above).
- Apps that need a login: pass `--storage-state auth.json` (a Playwright storage state) to `bugprint repro`.
- AI hypotheses can be wrong. They can only cite measured facts, and the UI drops ones that cite anything else, but the mechanism they propose is still a hypothesis.
- Gemini Nano: Chrome desktop with the Prompt API (built in as of Chrome 157), ~9,216-token input limit (the interpreter compresses the run to 150 events / 12,000 characters), single-turn only. The first call after a browser start can take minutes on a machine short of RAM (see above).

## Setup from a clean clone

Requirements: Node 22+ (tested on 24), pnpm 9, Java 17+ (Firestore emulator for rules tests), Chrome desktop (Nano measured on 157).

```
pnpm install
pnpm --filter @bugprint/repro exec playwright install chromium
cp .env.example .env            # Firebase web config; see below
pnpm dev:shop                   # demo shop http://localhost:5173 + API :8787
pnpm dev:console                # console http://localhost:5174
pnpm test                       # unit tests
pnpm test:rules                 # Firestore rules (emulator)
pnpm eval --runs 3              # scenario eval (needs nothing else running)
pnpm bugprint repro <capsule.json> --base-url http://localhost:5173 --runs 5
pnpm build:hosting && npx firebase deploy
```

Firebase project: enable **AI Logic** (Gemini Developer API), **Authentication** (Google provider), **Firestore**, **Remote Config** (optional; defaults are in code) and **App Check** with reCAPTCHA Enterprise (put the site key in `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`; for local dev, register a debug token under App Check → *Manage debug tokens* and put it in `VITE_APPCHECK_DEBUG_TOKEN`; never commit it). For reporter uploads, copy the workspace id and ingest key from the console (signed in → *Reporter setup*) into `.env`.

**Gemini Nano in Chrome:** in Chrome 157 the Prompt API is built in. The model (about 4 GB) downloads on first use; to check it, open `chrome://on-device-internals` (if it says debugging pages are disabled, turn on *Enable internal debugging pages* at `chrome://chrome-urls`), or run `await LanguageModel.availability()` in the DevTools console. Chrome does not run the on-device model in automation-controlled browsers, so the Nano eval page is opened by hand. Open the shop, reproduce a bug, click **Report a bug**: the steps carry an *On-device AI* badge when Nano ran, or *Steps generated from events* when it is unavailable (no cloud call is made in that case).

## License

Apache-2.0

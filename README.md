# BUGPRINT

**Every bug has a fingerprint. Capture it. Compare it. Reproduce it.**

BUGPRINT captures a web app bug as a privacy-safe capsule, lines up the failing run against a matching successful run to find the exact point where they diverged, and turns the capsule into a Playwright test that fails the same way on the developer's machine.

A web app for **Chrome**. Apache-2.0 licensed.

> Work in progress. This README is a stub; the full version (routing table, privacy, eval results) lands with milestone M5.

## Layout

```
packages/core   event model, compression, templates (pure TS)
packages/sdk    browser capture: fetch, clicks, navigation, errors, marks, stuck detection
packages/ai     Firebase AI Logic client: Incident Interpreter (ONLY_ON_DEVICE)
packages/repro  Playwright reproductions (M0 hand-written spec; generator in M3)
apps/demo-shop  instrumented shop with PLANTED bugs
apps/demo-api   Express API for the shop
```

## Run it

```
pnpm install
cp .env.example .env          # fill in the Firebase web config
pnpm dev:shop                 # shop on http://localhost:5173, API on :8787
pnpm test                     # unit tests
pnpm repro:m0                 # scenario 1 reproduction, 10 runs (needs: pnpm --filter @bugprint/repro exec playwright install chromium)
```

### Planted scenarios

All five bugs are **planted** for the demo (docs/SCENARIOS.md). Switch them with URL flags:

| URL | Planted bug | Trigger |
|---|---|---|
| `/#/` | 1. Double pay | double-click **Pay** at checkout: it stays on "Processing payment…" |
| `/?bug=2#/` | 2. Expired session | add an item, wait 9 s, open the cart: it shows empty |
| `/?bug=3#/` | 3. Server error | add the Desk Lamp: no message, wrong cart count |
| `/?bug=4#/` | 4. Stale total | at checkout press **+** then **Pay** straight away: 422 |
| `/?bug=5#/` | 5. Timeout | pay: client times out at 10 s and retries |

Add `fixed=1` (e.g. `/?bug=4&fixed=1#/`) for the fixed build. `pnpm --filter eval capsules` drives all five in a browser and checks their capsules.

### On-device check (Gemini Nano)

1. Chrome desktop 139+, enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, restart Chrome.
2. Use the shop, then open `http://localhost:5173/#/dev/nano` and click **Interpret events on device**.
3. Model status: `chrome://on-device-internals`.

## License

Apache-2.0

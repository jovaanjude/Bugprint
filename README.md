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

### Planted scenario 1: double pay

Open the shop, add an item, go to checkout and double-click **Pay**. Checkout stays on "Processing payment…". Add `?fixed=1` to the URL (`http://localhost:5173/?fixed=1#/`) for the fixed build.

### On-device check (Gemini Nano)

1. Chrome desktop 139+, enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, restart Chrome.
2. Use the shop, then open `http://localhost:5173/#/dev/nano` and click **Interpret events on device**.
3. Model status: `chrome://on-device-internals`.

## License

Apache-2.0

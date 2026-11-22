// Checks whether the automation profile can run the on-device model (raw Prompt API, setup check only:
// real measurements go through Firebase AI Logic in measure.spec.ts).
import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('C:/bugprint-realbug/chrome-nano', {
  channel: 'chrome',
  headless: false,
  ignoreDefaultArgs: ['--disable-component-update', '--disable-background-networking'],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.goto('https://example.com').catch(() => {});
for (let i = 0; i < 12; i++) {
  const a = await page.evaluate(() => globalThis.LanguageModel?.availability({ expectedOutputs: [{ type: 'text', languages: ['en'] }] })).catch((e) => `error ${e.message}`);
  console.log(`availability: ${a}`);
  if (a === 'available') break;
  await page.waitForTimeout(10000);
}
const r = await page.evaluate(async () => {
  try {
    const t = performance.now();
    const s = await LanguageModel.create({ expectedOutputs: [{ type: 'text', languages: ['en'] }] });
    const out = await s.prompt('Reply with the single word: ready');
    return `prompt ok in ${Math.round(performance.now() - t)} ms: ${out}`;
  } catch (e) { return `create failed: ${e.message}`; }
});
console.log(r);
await ctx.close();

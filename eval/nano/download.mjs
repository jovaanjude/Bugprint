// Downloads Gemini Nano into the separate automation profile using the real installed Chrome.
import { chromium } from '@playwright/test';
import { appendFileSync } from 'node:fs';
const LOG = 'C:/bugprint-realbug/nano-download.log';
const log = (m) => { appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`); console.log(m); };
const ctx = await chromium.launchPersistentContext('C:/bugprint-realbug/chrome-nano', {
  channel: 'chrome',
  headless: false,
  ignoreDefaultArgs: ['--disable-component-update', '--disable-background-networking'],
  args: ['--enable-features=OptimizationGuideOnDeviceModel:BypassPerfRequirement/true,PromptAPIForGeminiNano,PromptAPIForGeminiNanoMultimodalInput'],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
const avail = () => Promise.race([page.evaluate(() => globalThis.LanguageModel?.availability()), new Promise((r) => setTimeout(() => r('timeout'), 10000))]).catch((e) => `error ${e.message}`);
await page.goto('http://localhost:3000/health').catch(() => {});
await page.exposeFunction('bpLog', (m) => log(m));
for (let i = 0; i < 20; i++) {
  const a = await avail();
  log(`availability: ${a}`);
  if (a === 'downloadable' || a === 'downloading' || a === 'available') break;
  await page.waitForTimeout(15000);
}
await page.setContent('<button id="go">download</button>');
await page.evaluate(() => {
  document.getElementById('go').onclick = async () => {
    try {
      const s = await LanguageModel.create({ monitor(m) { m.addEventListener('downloadprogress', (e) => bpLog(`progress ${(e.loaded * 100).toFixed(1)}%`)); } });
      bpLog('created session: model ready');
      const out = await s.prompt('Reply with the single word: ready');
      bpLog(`prompt ok: ${out}`);
    } catch (e) { bpLog(`create failed: ${e.message}`); }
  };
});
await page.click('#go');
for (let i = 0; i < 360; i++) { // up to 60 min of download
  await page.waitForTimeout(10000);
  const a = await avail();
  if (i % 6 === 0) log(`availability: ${a}`);
  if (a === 'available') { await page.waitForTimeout(20000); break; }
}
await ctx.close();
log('done');

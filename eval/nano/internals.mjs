import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('C:/bugprint-realbug/chrome-nano', {
  channel: 'chrome',
  headless: false,
  args: ['--enable-features=OptimizationGuideOnDeviceModel:BypassPerfRequirement/true,PromptAPIForGeminiNano,PromptAPIForGeminiNanoMultimodalInput'],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.goto('chrome://chrome-urls');
await page.waitForTimeout(1500);
const btn = page.getByRole('button', { name: /enable internal debugging pages/i });
if (await btn.count()) await btn.first().click();
await page.waitForTimeout(1000);
await page.goto('chrome://on-device-internals');
await page.waitForTimeout(3000);
await page.waitForTimeout(6000);
await page.screenshot({ path: 'nano/tools.png' });
for (const tab of ['Broker State']) {
  const t = page.getByRole('tab', { name: tab });
  if (await t.count()) await t.first().click().catch(() => {});
}
await page.getByText('Broker State').first().click().catch(() => {});
await page.waitForTimeout(3000);
console.log('URL', page.url()); const txt = await page.evaluate(() => { const walk = (n) => (n.shadowRoot ? walk(n.shadowRoot) : '') + Array.from(n.childNodes || []).map((c) => c.nodeType === 3 ? c.textContent : walk(c)).join(' '); return walk(document.body); }); console.log(txt.replace(/s+/g, ' ').slice(0, 4000)); await page.screenshot({ path: 'nano/internals.png', fullPage: true });
await ctx.close();

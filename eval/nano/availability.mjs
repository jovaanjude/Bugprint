// Opens the real installed Chrome (separate profile) with the Prompt API flags and reports Gemini Nano availability.
import { chromium } from '@playwright/test';
const ctx = await chromium.launchPersistentContext('C:/bugprint-realbug/chrome-nano', {
  channel: 'chrome',
  headless: false,
  args: ['--enable-features=OptimizationGuideOnDeviceModel:BypassPerfRequirement/true,PromptAPIForGeminiNano,PromptAPIForGeminiNanoMultimodalInput'],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.goto('http://localhost:3000/health').catch(() => page.goto('about:blank'));
const r = await page.evaluate(async () => {
  const LM = globalThis.LanguageModel;
  if (!LM) return { api: false };
  return { api: true, availability: await LM.availability() };
});
console.log(JSON.stringify(r));
await ctx.close();

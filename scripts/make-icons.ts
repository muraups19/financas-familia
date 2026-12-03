/** Renders PWA PNG icons from client/public/icon.svg using the preinstalled Chromium (run once; output is committed). */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// Playwright is resolved from the global install (not a project dependency).
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const svg = readFileSync('client/public/icon.svg', 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [size, file] of [[180, 'apple-touch-icon.png'], [192, 'icon-192.png'], [512, 'icon-512.png']] as const) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:#4d7cff">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `).replace('rx="112"', 'rx="0"')}</body></html>`);
  await page.screenshot({ path: `client/public/${file}` });
}
await browser.close();

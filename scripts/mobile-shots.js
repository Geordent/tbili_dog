// One-off: capture mobile screenshots of key pages. Requires the dev server
// running on http://localhost:3000. Run: node scripts/mobile-shots.js
const fs = require('fs');
const { chromium } = require('playwright');

const BASE = 'http://localhost:3000';
const DIR = 'D:/Projects/tbilidog/.tmp-shots';

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();

  // Landing — full page
  await page.goto(`${BASE}/ru`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${DIR}/m-home-full.png`, fullPage: true });

  // Landing — hero (above the fold)
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${DIR}/m-1-hero.png` });

  // Booking form
  await page.evaluate(() => document.querySelector('#booking')?.scrollIntoView());
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${DIR}/m-2-booking.png` });

  // Login page — full
  await page.goto(`${BASE}/ru/auth/login`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${DIR}/m-3-login.png`, fullPage: true });

  await browser.close();
  console.log('screenshots saved to', DIR);
  console.log(fs.readdirSync(DIR).join('\n'));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

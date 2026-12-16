import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1470, height: 801 } });
await page.goto('http://127.0.0.1:55163/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const result = await page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('button, a, [role="button"]')) {
    const r = el.getBoundingClientRect();
    if (r.top > 120 || r.width === 0) continue;
    out.push({
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width),
      aria: el.getAttribute('aria-label'), title: el.getAttribute('title'),
      cls: (el.className || '').toString().slice(0, 80),
      svg: el.querySelector('svg')?.getAttribute('class')?.slice(0, 60) || null,
      text: (el.textContent || '').trim().slice(0, 20),
    });
  }
  return out;
});
console.log(JSON.stringify(result, null, 1));
await page.screenshot({ path: '/tmp/onedesign-home.png' });
await browser.close();

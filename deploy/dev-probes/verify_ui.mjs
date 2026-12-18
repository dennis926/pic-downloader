import puppeteer from 'puppeteer-core';
import fs from 'fs';

import { chromeVersionHint } from '../../lib/browser.js';
const exe = process.env.CHROME_PATH || chromeVersionHint();
const BASE = process.env.BASE || 'https://pic.needai.ren';
const browser = await puppeteer.launch({
  executablePath: exe, headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--lang=zh-CN'],
});
const errors = [];
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 160)); });
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message).slice(0, 160)));
page.on('requestfailed', (r) => {
  const u = r.url();
  if (!/favicon|google|doubleclick/.test(u)) errors.push('reqfail: ' + u.slice(0, 100) + ' ' + (r.failure()?.errorText || ''));
});

const resp = await page.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 45000 });
console.log('status', resp.status());
const icon = await page.evaluate(async () => {
  const r = await fetch('/favicon.svg');
  return r.status + ' ' + r.headers.get('content-type');
});
console.log('favicon', icon);
console.log('og', await page.evaluate(() => document.querySelector('meta[property="og:title"]')?.content || 'none'));

await page.type('#linkInput', 'https://www.rednote.com/discovery/item/683e8f9a000000002202fed1');
await page.click('#parseBtn');
await page.waitForFunction("document.querySelectorAll('figure.thumb').length > 0", { timeout: 40000 });
const stats = await page.evaluate(() => ({
  thumbs: document.querySelectorAll('figure.thumb').length,
  sel: (document.querySelector('#selSummary') || {}).innerText || '',
  overflow: document.documentElement.scrollWidth + '/' + document.documentElement.clientWidth,
  topbarH: Math.round(document.querySelector('.topbar').getBoundingClientRect().height),
}));
console.log(JSON.stringify(stats));
await page.screenshot({ path: '/tmp/pic-final-desktop.png' });
const mobile = await browser.newPage();
await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await mobile.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 45000 });
await mobile.screenshot({ path: '/tmp/pic-final-mobile-empty.png' });
await mobile.type('#linkInput', 'https://www.rednote.com/discovery/item/683e8f9a000000002202fed1');
await mobile.click('#parseBtn');
await mobile.waitForFunction("document.querySelectorAll('figure.thumb').length > 0", { timeout: 40000 });
await mobile.screenshot({ path: '/tmp/pic-final-mobile.png' });
console.log('mobile overflow', await mobile.evaluate(() => document.documentElement.scrollWidth + '/' + document.documentElement.clientWidth));
console.log('errors', errors.length, JSON.stringify(errors.slice(0, 6)));
await browser.close();
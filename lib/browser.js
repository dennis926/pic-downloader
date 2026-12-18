import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { UA_DESKTOP, log, sleep } from './util.js';

/**
 * 浏览器可执行文件查找顺序：
 * 1. 环境变量 CHROME_PATH（迁到新机器时最省事，systemd 里配一行即可）
 * 2. Playwright 自带内核（本机常用，目录名带版本号，用通配符找最新的）
 * 3. 系统包（Debian/Ubuntu 的 chromium、RHEL 的 chromium-browser、Chrome 官方包）
 */
function msPlaywrightChromes() {
  const out = [];
  for (const base of [`${process.env.HOME || ''}/.cache/ms-playwright`, '/root/.cache/ms-playwright', '/ms-playwright']) {
    if (!base || !fs.existsSync(base)) continue;
    try {
      for (const dir of fs.readdirSync(base)) {
        if (!/^chromium-\d+$/.test(dir)) continue;
        for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
          const p = `${base}/${dir}/${sub}`;
          if (fs.existsSync(p)) out.push({ p, rank: Number(dir.split('-')[1]) });
        }
      }
    } catch { /* 没权限就算了 */ }
  }
  return out.sort((a, b) => b.rank - a.rank).map((x) => x.p);
}

const SYSTEM_CHROMES = [
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/microsoft-edge',
  '/snap/bin/chromium',
  '/opt/google/chrome/chrome',
];

function chromePath() {
  const env = (process.env.CHROME_PATH || '').trim();
  if (env) {
    if (!fs.existsSync(env)) throw new Error(`CHROME_PATH 指向的文件不存在：${env}`);
    return env;
  }
  const p = [...msPlaywrightChromes(), ...SYSTEM_CHROMES].find((x) => fs.existsSync(x));
  if (!p) {
    throw new Error(
      '未找到 Chromium/Chrome。请安装一个（apt install chromium / npx playwright install chromium），' +
      '或在 systemd 单元里设置环境变量 CHROME_PATH=/path/to/chrome'
    );
  }
  return p;
}

export function chromeVersionHint() {
  try { return chromePath(); } catch (e) { return '未找到：' + e.message; }
}

let browser = null;
let launching = null;
let activePages = 0;
const MAX_PAGES = 2;
let lastUsed = Date.now();
let idleTimer = null;

const sleepers = [];
function acquireSlot() {
  if (activePages < MAX_PAGES) { activePages += 1; return Promise.resolve(); }
  return new Promise((resolve) => sleepers.push(resolve)).then(() => { activePages += 1; });
}
function releaseSlot() {
  activePages = Math.max(0, activePages - 1);
  const next = sleepers.shift();
  if (next) next();
}

async function launch() {
  const headful = !!process.env.DISPLAY;
  const args = [
    '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
    '--disable-gpu', '--lang=zh-CN', '--disable-blink-features=AutomationControlled',
    '--window-size=1280,900', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--mute-audio',
  ];
  const b = await puppeteer.launch({
    executablePath: chromePath(),
    headless: headful ? false : 'shell',
    defaultViewport: { width: 1280, height: 900 },
    args,
    protocolTimeout: 120000,
  });
  b.on('disconnected', () => { if (browser === b) browser = null; });
  return b;
}

export async function getBrowser() {
  lastUsed = Date.now();
  if (browser && browser.connected) return browser;
  if (!launching) {
    launching = launch().then((b) => { browser = b; log('[browser] launched, headful =', !!process.env.DISPLAY); return b; })
      .catch((e) => { browser = null; throw e; })
      .finally(() => { launching = null; });
  }
  return launching;
}

export async function withPage(fn, { mobile = false, blockMedia = true } = {}) {
  await ensureHeadroom(Number(process.env.BROWSER_MIN_AVAIL_MB || 500));  // 先看内存水位：没别的请求在跑时可安全释放常驻浏览器
  await acquireSlot();
  let page;
  try {
    const b = await getBrowser();
    page = await b.newPage();
    await page.setUserAgent(mobile ? require_mobile_ua() : UA_DESKTOP);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'zh-CN,zh;q=0.9' });
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(45000);
    if (blockMedia) {
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        const t = req.resourceType();
        if (t === 'media' || t === 'font') req.abort().catch(() => {});
        else req.continue().catch(() => {});
      });
    }
    return await fn(page);
  } finally {
    if (page) { try { await page.close(); } catch { /* ignore */ } }
    releaseSlot();
    lastUsed = Date.now();
  }
}

function require_mobile_ua() {
  return 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
}

/** 轮询等待条件成立 */
export async function waitFor(page, fn, { timeout = 20000, interval = 400 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await page.evaluate(fn);
      if (last) return last;
    } catch { /* 页面可能在跳转 */ }
    await sleep(interval);
  }
  return null;
}

export async function closeBrowser() {
  if (browser) { try { await browser.close(); } catch { /* ignore */ } browser = null; }
}

/**
 * 可用内存水位保护。
 * 实测教训：整机可用内存掉到 1.8G 附近时，抖音页会渲染不出来，接口报“页面没有加载出图片”，
 * 重启服务（等于释放 Chrome）后同一链接立刻恢复正常。所以解析前先看水位，
 * 不够就先关掉常驻浏览器，让它按需重新拉起。
 */
export function availableMB() {
  try {
    const s = fs.readFileSync('/proc/meminfo', 'utf8');
    const m = s.match(/MemAvailable:\s+(\d+)\s+kB/);
    return m ? Math.round(Number(m[1]) / 1024) : null;
  } catch { return null; }
}

export async function ensureHeadroom(need = 500) {
  if (activePages > 0) return false;           // 有请求在跑，不动
  const mb = availableMB();
  if (mb === null || mb >= need) return false;
  log(`[browser] 可用内存仅 ${mb}MB（阈值 ${need}MB），先关闭常驻浏览器再重开`);
  await closeBrowser();
  await sleep(600);
  return true;
}

// 空闲 3 分钟后关闭浏览器；内存吃紧时更积极释放（Chrome 常驻约 300–500MB）
setInterval(() => {
  if (!browser || activePages > 0) return;
  const idleMs = Date.now() - lastUsed;
  const mb = availableMB();
  if (idleMs > 3 * 60 * 1000 || (mb !== null && mb < 700 && idleMs > 30 * 1000)) {
    log(`[browser] 释放常驻浏览器（空闲 ${Math.round(idleMs / 1000)}s，可用 ${mb ?? '?'}MB）`);
    closeBrowser();
  }
}, 60 * 1000).unref();

export { idleTimer };
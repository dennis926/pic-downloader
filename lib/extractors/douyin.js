import { withPage } from '../browser.js';
import { closeBrowser } from '../browser.js';
import { douyinTarget, isShortLink } from '../links.js';
import { ExtractError } from '../errors.js';
import { log, sleep } from '../util.js';
import { request } from '../net.js';

const PAGE_JS = () => {
  const root = document.querySelector('[data-e2e="note-detail"]') || document.body;
  const imgs = Array.from(root.querySelectorAll('img')).map((i) => i.currentSrc || i.src).filter(Boolean);
  const hits = imgs.filter((s) => /aweme-images/.test(s));
  const seen = new Set();
  const urls = [];
  for (const u of hits) {
    const m = u.match(/\/tos-cn-[^/]+\/([^~?]+)/);
    const key = m ? m[1] : u;
    if (seen.has(key)) continue;
    seen.add(key);
    urls.push(u);
  }
  const counter = (document.body.innerText.match(/(\d+)\s*\/\s*(\d+)/) || [])[2];
  const authorEl = root.querySelector('a[href*="/user/"] span, [data-e2e="user-name"], span[class*="name"]');
  return {
    urls,
    counter: counter ? Number(counter) : 0,
    title: (document.title || '').replace(/\s*-\s*抖音\s*$/, '').trim(),
    author: authorEl ? authorEl.innerText.trim().slice(0, 40) : '',
  };
};

async function renderNote(target, id) {
  const once = () => withPage(async (page) => {
    try { await page.goto(target, { waitUntil: 'domcontentloaded' }); }
    catch (e) { if (!/timeout/i.test(String(e.message))) throw e; }

    let best = null;
    let stable = 0;
    for (let i = 0; i < 16; i++) {
      await sleep(900);
      const d = await page.evaluate(PAGE_JS).catch(() => null);
      if (!d) continue;
      if (d.urls.length) {
        if (best && d.urls.length === best.urls.length) stable += 1; else stable = 0;
        best = d;
        if (d.counter > 0 && d.urls.length >= d.counter) break;
        if (stable >= 2) break;
      }
    }
    if (best && best.urls.length) return best;

    const text = await page.evaluate(() => (document.body ? document.body.innerText.slice(0, 400) : '')).catch(() => '');
    if (/作品不存在|内容不存在|已删除/.test(text)) throw new ExtractError('EMPTY', '这条抖音作品不存在或已被删除');
    if (/验证|风控|异常/.test(text)) throw new ExtractError('DY_LIMIT', '抖音触发了风控验证，请稍后再试');
    throw new ExtractError('DY_LIMIT', '抖音页面没有加载出图片，请稍后再试');
  });

  try {
    return await once();
  } catch (e) {
    // 只在“没渲染出来”这种可自愈的情况下重试：多半是常驻浏览器内存涨了或页面被拦
    if (e instanceof ExtractError && e.code === 'DY_LIMIT') {
      log(`[douyin] 首次渲染失败（${e.message}），释放浏览器后重试一次`);
      await closeBrowser();
      await sleep(1500);
      return await once();
    }
    throw e;
  }
}

async function resolveShort(u) {
  try {
    const res = await request(u, { timeout: 12000 });
    if (res.url && /douyin\.com\/(?:note|video|slides)\/\d+/.test(res.url)) return res.url;
    const txt = await res.text().catch(() => '');
    const m = String(txt).match(/(https?:\/\/(?:www\.)?(?:douyin|iesdouyin)\.com\/[^"'\s<>]+)/);
    if (m) return m[1];
  } catch { /* 浏览器兜底 */ }
  return withPage(async (page) => {
    try { await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 25000 }); } catch { /* 看地址 */ }
    await sleep(2000);
    const href = page.url();
    return /douyin\.com\/(?:note|video|slides)\/\d+/.test(href) ? href : '';
  });
}

export async function parseDouyin(rawUrl) {
  let url = rawUrl;
  if (isShortLink(url)) {
    const r = await resolveShort(url);
    if (!r) throw new ExtractError('DY_EXPIRED', '抖音短链已失效或无法跳转，请在 App 里重新复制分享链接');
    url = r;
  }
  const { id, kind } = douyinTarget(url);
  if (!id) throw new ExtractError('INVALID_LINK', '没有从抖音链接里识别出作品编号');
  if (kind === 'video') {
    throw new ExtractError('DY_VIDEO', '这是抖音视频作品，本工具只提取「图文」作品里的图片。请在 App 里打开一条图文笔记，再复制分享链接');
  }

  const target = `https://www.douyin.com/${kind === 'video' ? 'video' : 'note'}/${id}`;

  const data = await renderNote(target, id);

  const title = (data.title || '').split('\n')[0].slice(0, 60) || `抖音图文 ${id.slice(-6)}`;
  const images = data.urls.map((u, i) => ({ url: u, w: 0, h: 0, index: i + 1 }));
  if (!images.length) throw new ExtractError('EMPTY', '这条抖音作品没有可下载的图片');

  return {
    platform: 'douyin',
    id: `douyin:${id}`,
    title,
    author: data.author || '',
    sourceUrl: rawUrl,
    resolvedUrl: target,
    kind: kind === 'video' ? 'video' : 'images',
    videoUrl: '',
    notice: kind === 'video' ? '这是视频作品，抖音只提供封面图' : '',
    images,
    extra: { awemeId: id },
  };
}
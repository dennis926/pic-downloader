import { fetchText } from '../net.js';
import { withPage } from '../browser.js';
import { ExtractError } from '../errors.js';
import { sleep } from '../util.js';

const BAD_PATTERNS = /(logo|avatar|icon|qrcode|qr-code|favicon|sprite|emoji|blank\.|placeholder|loading\.|spacer|1x1)/i;

function absUrl(u, base) {
  try { return new URL(u.replace(/&amp;/g, '&'), base).href; } catch { return ''; }
}

export async function parseGeneric(rawUrl) {
  let res;
  try { res = await fetchText(rawUrl, { timeout: 20000 }); }
  catch { res = null; }

  const html = (res && res.text) || '';
  const base = (res && res.url) || rawUrl;
  const title = (html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i) || [])[1]
    || (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const cleanTitle = String(title).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim().slice(0, 80);

  const urls = [];
  const push = (u) => {
    if (!u) return;
    let s = String(u).trim();
    if (/^data:/i.test(s) || /\.svg(\?|$)/i.test(s)) return;
    s = absUrl(s, base);
    if (!s || !/^https?:/i.test(s)) return;
    if (BAD_PATTERNS.test(s) && !/\.(jpe?g|png|webp)/i.test(s)) return;
    if (!urls.includes(s)) urls.push(s);
  };

  for (const tag of (html.match(/<img\b[^>]*>/gi) || [])) {
    const dz = tag.match(/data-src="([^"]+)"/i) || tag.match(/data-original="([^"]+)"/i)
      || tag.match(/data-lazy-src="([^"]+)"/i) || tag.match(/\ssrcset="([^",\s]+)/i)
      || tag.match(/\ssrc="([^"]+)"/i);
    if (dz) push(dz[1]);
  }
  const og = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]*)"/i);
  if (og) push(og[1]);

  let images = urls.map((u, i) => ({ url: u, w: 0, h: 0, index: i + 1 }));

  // 抓不到图（前端渲染页面）时用浏览器兜底
  if (images.length < 2) {
    const dom = await withPage(async (page) => {
      try { await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 }); }
      catch { return []; }
      await sleep(2500);
      await page.evaluate(() => window.scrollBy(0, 1200)).catch(() => {});
      await sleep(1200);
      return page.evaluate(() => Array.from(document.querySelectorAll('img'))
        .filter((i) => i.naturalWidth >= 300 && i.naturalHeight >= 200)
        .map((i) => i.currentSrc || i.src).filter(Boolean)).catch(() => []);
    }).catch(() => []);
    const add = [];
    for (const u of dom) { if (!urls.includes(u)) add.push(u); }
    images = urls.concat(add).slice(0, 150).map((u, i) => ({ url: u, w: 0, h: 0, index: i + 1 }));
  }

  if (!images.length) throw new ExtractError('EMPTY', '这个页面没有找到可下载的图片（可能是需要登录或纯文字页面）');

  return {
    platform: 'generic',
    id: 'web:' + Buffer.from(base).toString('base64url').slice(0, 16),
    title: cleanTitle || '网页图片',
    author: (() => {
      try { return new URL(base).hostname.replace(/^www\./, ''); } catch { return ''; }
    })(),
    sourceUrl: rawUrl,
    resolvedUrl: base,
    kind: 'article',
    notice: images.length > 1 ? '' : '页面里只找到 1 张图片',
    images: images.slice(0, 150),
    extra: {},
  };
}
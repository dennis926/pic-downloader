import { withPage, waitFor } from '../browser.js';
import { xhsNoteId, isShortLink } from '../links.js';
import { ExtractError } from '../errors.js';
import { sleep } from '../util.js';

const NOTE_URL = (id, token) =>
  `https://www.rednote.com/discovery/item/${id}${token ? `?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_share` : ''}`;

const STATE_JS = () => {
  try {
    const s = window.__INITIAL_STATE__;
    const nd = s && s.note && s.note.noteDetailMap;
    if (!nd) return null;
    const ids = Object.keys(nd);
    if (!ids.length) return null;
    const n = (nd[ids[0]] || {}).note || {};
    if (!n.title && !n.desc && !(n.imageList || []).length) return null;
    const images = (n.imageList || []).map((it) => {
      const info = (it.infoList || []).find((x) => x.imageScene === 'WB_DFT');
      return {
        url: it.urlDefault || (info && info.url) || it.url || it.urlPre || '',
        w: it.width || 0,
        h: it.height || 0,
        live: !!(it.livePhoto && it.stream),
      };
    }).filter((x) => /^https?:/.test(x.url));
    const user = n.user || {};
    const video = n.video && n.video.media && n.video.media.stream
      ? (n.video.media.stream.h264 || []).map((v) => v.masterUrl).filter(Boolean)[0] || ''
      : '';
    return {
      id: n.noteId || ids[0],
      title: (n.title || '').trim(),
      desc: (n.desc || '').trim(),
      type: n.type || 'normal',
      author: (user.nickname || user.nickName || user.name || '').trim(),
      images,
      video,
      count: (n.imageList || []).length,
    };
  } catch { return null; }
};

function blockedReason(text) {
  const t = String(text || '');
  if (/当前笔记暂时无法浏览|笔记不存在|内容不存在|已删除/.test(t)) return 'gone';
  if (/安全验证|滑动验证|请完成验证|异常访问/.test(t)) return 'verify';
  if (/登录后查看|请先登录|扫码登录/.test(t)) return 'login';
  return '';
}

export async function parseXhs(rawUrl) {
  let url = rawUrl;
  let token = '';
  try { token = new URL(url).searchParams.get('xsec_token') || ''; } catch { /* ignore */ }

  if (isShortLink(url)) {
    const resolved = await resolveShortLink(url);
    if (!resolved) throw new ExtractError('XHS_EXPIRED', '小红书短链已失效或无法跳转，请在 App 里重新复制分享链接');
    url = resolved;
    try { token = new URL(url).searchParams.get('xsec_token') || token; } catch { /* ignore */ }
  }

  const id = xhsNoteId(url);
  if (!id) throw new ExtractError('INVALID_LINK', '没有从小红书链接里识别出笔记编号，请复制完整的笔记链接');

  const target = NOTE_URL(id, token);
  const data = await withPage(async (page) => {
    try {
      await page.goto(target, { waitUntil: 'domcontentloaded' });
    } catch (e) {
      if (!/timeout/i.test(String(e.message))) throw e;
    }
    let got = await waitFor(page, STATE_JS, { timeout: 18000, interval: 600 });
    if (!got) {
      // 有些链接需要再多等一会儿，或需要滚到底部触发懒加载
      await page.evaluate(() => window.scrollBy(0, 600)).catch(() => {});
      await sleep(2500);
      got = await waitFor(page, STATE_JS, { timeout: 8000, interval: 600 });
    }
    if (!got) {
      const text = await page.evaluate(() => document.body ? document.body.innerText.slice(0, 600) : '').catch(() => '');
      const why = blockedReason(text);
      if (why === 'gone') throw new ExtractError('XHS_EMPTY', '这条小红书笔记已删除或暂时无法浏览');
      if (!token) throw new ExtractError('XHS_TOKEN', '小红书链接缺少 xsec_token（问号后面的部分），请在 App 里点「分享 → 复制链接」，把整段文字粘贴进来');
      throw new ExtractError('XHS_LIMIT', '小红书拒绝了这次访问（安全验证或需要登录），请稍后再试');
    }
    return got;
  });

  const title = data.title || (data.desc ? data.desc.split(/[\n。！!？?]/)[0].slice(0, 40) : '') || '小红书笔记';
  const images = data.images.map((it, i) => ({
    url: it.url,
    w: it.w, h: it.h,
    live: it.live,
    index: i + 1,
  }));

  const result = {
    platform: 'xhs',
    id: `xhs:${data.id}`,
    title,
    author: data.author,
    sourceUrl: rawUrl,
    resolvedUrl: target,
    kind: data.type === 'video' ? 'video' : 'images',
    videoUrl: data.video || '',
    desc: data.desc.slice(0, 300),
    images,
    notice: '',
    extra: { noteId: data.id, type: data.type },
  };

  if (data.type === 'video' && images.length <= 1) {
    result.notice = '这条笔记是视频作品，小红书只提供封面图';
  }
  if (!images.length) throw new ExtractError('XHS_EMPTY', '这条小红书笔记没有图片（可能是纯视频或纯文字笔记）');
  return result;
}

/** 短链解析：交给浏览器跳转，能拿到带 xsec_token 的完整地址 */
async function resolveShortLink(u) {
  return withPage(async (page) => {
    try {
      await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 25000 });
    } catch { /* 继续看地址 */ }
    for (let i = 0; i < 10; i++) {
      await sleep(600);
      let href = '';
      try { href = page.url(); } catch { href = ''; }
      if (/rednote\.com|xiaohongshu\.com/.test(href) && /\/(explore|discovery|note)\//.test(href)) return href;
      if (href && /^(https?:\/\/)?(www\.)?(rednote\.com|xiaohongshu\.com)\/?$/.test(href.replace(/\/$/, ''))) return '';
    }
    const final = page.url();
    return /\/(explore|discovery|note)\//.test(final) ? final : '';
  });
}
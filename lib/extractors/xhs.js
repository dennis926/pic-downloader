import { withPage, waitFor } from '../browser.js';
import { xhsNoteId, isShortLink } from '../links.js';
import { ExtractError } from '../errors.js';
import { sleep } from '../util.js';

/** 依次尝试的候选地址：优先保留原始路径与 query（xsec_token 与 xsec_source 必须成对），再退到通用形式 */
export function buildTargets(rawUrl, id) {
  let search = '';
  let pathname = '';
  try {
    const u = new URL(rawUrl);
    search = u.search || '';
    pathname = u.pathname || '';
  } catch { /* ignore */ }
  const canonical = `/discovery/item/${id}`;
  const list = [];
  // 1) 原路径 + 原 query：token 有时与 xsec_source、路径形式绑定
  if (new RegExp(`/(?:explore|discovery/item|note)/${id}`, 'i').test(pathname)) {
    list.push(`https://www.rednote.com${pathname}${search}`);
  }
  // 2) 标准笔记路径 + 原 query
  if (search) list.push(`https://www.rednote.com${canonical}${search}`);
  // 3) 重配 xsec_source（原始来源缺失时兜底）
  const token = (search.match(/[?&]xsec_token=([^&#]+)/) || [])[1] || '';
  if (token) list.push(`https://www.rednote.com${canonical}?xsec_token=${token}&xsec_source=pc_share`);
  if (token) list.push(`https://www.rednote.com${canonical}?xsec_token=${token}&xsec_source=pc_feed`);
  // 4) 裸链接（无需 token 的公开笔记）
  list.push(`https://www.rednote.com${canonical}`);
  return [...new Set(list)];
}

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
  // "当前笔记暂时无法浏览" 在无 token / 风控时也会出现，不能当成"已删除"
  if (/笔记不存在|内容不存在|已删除|仅自己可见|error_code=300003/.test(t)) return 'gone';
  if (/当前笔记暂时无法浏览|安全限制|error_code=3000(31|11)|安全验证|滑动验证|请完成验证|异常访问/.test(t)) return 'restricted';
  if (/登录后查看|请先登录|扫码登录/.test(t)) return 'login';
  return '';
}

const WHY_RANK = { gone: 4, restricted: 3, login: 2, empty: 1 };

export async function parseXhs(rawUrl) {
  let url = rawUrl;

  if (isShortLink(url)) {
    const resolved = await resolveShortLink(url);
    if (!resolved) throw new ExtractError('XHS_EXPIRED', '小红书短链已失效或无法跳转，请在 App 里重新复制分享链接');
    url = resolved;
  }

  const id = xhsNoteId(url);
  if (!id) throw new ExtractError('INVALID_LINK', '没有从小红书链接里识别出笔记编号，请复制完整的笔记链接');

  const targets = buildTargets(url, id);
  const hasToken = targets.some((t) => /xsec_token=/.test(t));
  let why = '';

  const data = await withPage(async (page) => {
    for (const target of targets) {
      try {
        await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25000 });
      } catch (e) {
        if (!/timeout/i.test(String(e.message))) { /* 看页面状态再判断 */ }
      }
      let got = await waitFor(page, STATE_JS, { timeout: 15000, interval: 600 });
      if (!got) {
        // 部分链接需要滚动触发懒加载
        await page.evaluate(() => window.scrollBy(0, 600)).catch(() => {});
        await sleep(2000);
        got = await waitFor(page, STATE_JS, { timeout: 6000, interval: 600 });
      }
      if (got) return got;

      const text = await page.evaluate(() => (document.body ? document.body.innerText.slice(0, 600) : '')).catch(() => '');
      const r = blockedReason(text) || 'empty';
      if ((WHY_RANK[r] || 0) > (WHY_RANK[why] || 0)) why = r;
    }
    return null;
  });

  if (!data) {
    if (why === 'gone') throw new ExtractError('XHS_EMPTY', '这条小红书笔记可能已删除，或作者设成了仅自己可见');
    if (why === 'login') throw new ExtractError('XHS_TOKEN', '小红书要求登录后才能查看这篇笔记，请改用小红书 App 的「分享 → 复制链接」');
    if (!hasToken) {
      throw new ExtractError('XHS_TOKEN', '这个链接里没有 xsec_token：请在小红书网页版打开这篇笔记，从地址栏复制完整链接（问号后面的参数也要带上），或用 App 分享链接');
    }
    throw new ExtractError('XHS_LIMIT', '小红书拒绝了这次访问（风控拦截 300031）：链接里的 xsec_token 可能已过期。请在网页版重新打开这篇笔记、重新复制一次完整链接再试');
  }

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
    resolvedUrl: targets[0],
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
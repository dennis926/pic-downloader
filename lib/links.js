// 链接识别与规范化
// 注意：? & = 必须保留在 URL 内（小红书/抖音的 xsec_token、modal_id 都在 query 里），
// 句尾标点改在匹配后统一剥离。
const URL_RE = /https?:\/\/[^\s<>"'，。；;、！!()（）【】\[\]{}《》「」『』\u4e00-\u9fff]+/gi;

export function extractUrls(text) {
  // 先还原 HTML 转义（网页版复制常见 &amp;），否则正则会在 &amp; 的分号处断开
  const src = String(text || '').replace(/&amp;/gi, '&');
  const found = src.match(URL_RE) || [];
  const out = [];
  for (let raw of found) {
    let u = raw.trim();
    // 零宽字符清理（微信/网页复制常见）
    u = u.replace(/[\u200b\u200e\u200f\ufeff]/g, '');
    // HTML 转义还原
    u = u.replace(/&amp;/gi, '&');
    // 剥掉粘在链接尾部的句尾标点；注意不要剥 base64 结尾的 '='（xsec_token 常见）
    u = u.replace(/[.,;:!?'"。！？，；、：）)】\]}>》」』\s]+$/, '');
    u = u.replace(/[?&]+$/, '');
    if (!/^https?:\/\//i.test(u)) continue;
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

const HOSTS = {
  xhs: ['xiaohongshu.com', 'xhslink.com', 'xhslink.cn', 'rednote.com'],
  douyin: ['douyin.com', 'iesdouyin.com'],
  wechat: ['mp.weixin.qq.com'],
};

export function hostOf(u) {
  try { return new URL(u).hostname.toLowerCase(); } catch { return ''; }
}

export function platformOf(u) {
  const h = hostOf(u);
  for (const [p, list] of Object.entries(HOSTS)) {
    if (list.some((d) => h === d || h.endsWith('.' + d))) return p;
  }
  return 'generic';
}

export function isShortLink(u) {
  const h = hostOf(u);
  return /^(xhslink\.com|xhslink\.cn|v\.douyin\.com)$/.test(h);
}

/** 从小红书链接里取笔记 id */
export function xhsNoteId(u) {
  const s = String(u);
  let m = s.match(/\/(?:explore|discovery\/item)\/([0-9a-f]{24})/i);
  if (m) return m[1];
  m = s.match(/\/user\/profile\/[0-9a-zA-Z]+\/([0-9a-f]{24})/i);
  if (m) return m[1];
  m = s.match(/\/note\/([0-9a-f]{24})/i);
  if (m) return m[1];
  m = s.match(/([0-9a-f]{24})/i);
  if (m) return m[1];
  return '';
}

/** 从抖音链接里取作品 id 与类型 */
export function douyinTarget(u) {
  const s = String(u);
  let kind = 'note';
  let m = s.match(/\/(note|slides|video|share\/note|share\/video)\/(\d{6,25})/i);
  if (m) {
    kind = /video/i.test(m[1]) ? 'video' : 'note';
    return { id: m[2], kind };
  }
  m = s.match(/[?&](?:modal_id|aweme_id|item_id)=(\d{6,25})/);
  if (m) return { id: m[1], kind: 'note' };
  m = s.match(/(\d{15,25})/);
  if (m) return { id: m[1], kind: 'note' };
  return { id: '', kind };
}

export function platformName(p) {
  return { xhs: '小红书', douyin: '抖音', wechat: '微信公众号', generic: '网页' }[p] || '网页';
}
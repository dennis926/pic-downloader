import { UA_DESKTOP } from './util.js';

const MAX_BYTES = 30 * 1024 * 1024; // 单张图片上限 30MB

export const PLATFORM_REFERER = {
  xhs: 'https://www.xiaohongshu.com/',
  douyin: 'https://www.douyin.com/',
  wechat: 'https://mp.weixin.qq.com/',
  generic: '',
};

/** 带超时与大小限制的请求 */
export async function request(url, { timeout = 20000, headers = {}, sizeLimit = MAX_BYTES } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': UA_DESKTOP,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        ...headers,
      },
    });
    // 把 signal 挂到响应上，供调用方在读取 body 期间保持超时有效
    res.__abort = () => ctrl.abort();
    res.__clear = () => clearTimeout(timer);
    return res;
  } catch (e) {
    clearTimeout(timer);
    throw e;
  }
}

async function readBody(res) {
  try {
    return Buffer.from(await res.arrayBuffer());
  } finally {
    res.__clear && res.__clear();
  }
}

export async function fetchText(url, opts = {}) {
  const res = await request(url, opts);
  const buf = await readBody(res);
  const charset = (res.headers.get('content-type') || '').match(/charset=([\w-]+)/i)?.[1] || 'utf-8';
  let text;
  try { text = new TextDecoder(charset.toLowerCase() === 'gb2312' ? 'gbk' : charset).decode(buf); }
  catch { text = buf.toString('utf8'); }
  return { status: res.status, url: res.url, text, headers: res.headers };
}

export async function fetchBuffer(url, { referer, timeout = 25000, sizeLimit = MAX_BYTES } = {}) {
  const headers = {};
  if (referer) headers.Referer = referer;
  const res = await request(url, { timeout, headers });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type && !type.startsWith('image/') && type !== 'application/octet-stream') {
    throw new Error(`返回的不是图片（${type || '未知类型'}）`);
  }
  const len = Number(res.headers.get('content-length') || 0);
  if (len > sizeLimit) { res.__clear && res.__clear(); throw new Error('图片超过大小上限'); }
  const buf = await readBody(res);
  if (buf.length > sizeLimit) throw new Error('图片超过大小上限');
  if (buf.length < 200) throw new Error('图片内容为空');
  return { buf, type, url: res.url, length: buf.length };
}

/** 通过文件头判断真实图片类型 */
export function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.slice(0, 6).toString('ascii').match(/^GIF8[79]a$/)) return 'image/gif';
  if (buf.slice(0, 2).toString('ascii') === 'BM') return 'image/bmp';
  if (buf.slice(4, 8).toString('ascii') === 'ftyp') return 'image/avif';
  return '';
}
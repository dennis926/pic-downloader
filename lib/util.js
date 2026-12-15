import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DATA_DIR = path.join(ROOT, 'data');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const ZIP_DIR = path.join(DATA_DIR, 'zips');
export const PORT = Number(process.env.PORT || 3005);
export const STATE_DIR = path.join(ROOT, '.state');

export const SECRET_FILE = path.join(STATE_DIR, 'secret.key');
fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(ZIP_DIR, { recursive: true });

function loadSecret() {
  try {
    const s = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (s.length >= 32) return s;
  } catch { /* create below */ }
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

export const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function signUrl(u) {
  return crypto.createHmac('sha256', SECRET).update(String(u)).digest('hex').slice(0, 20);
}

export function verifySig(u, sig) {
  const want = signUrl(u);
  if (typeof sig !== 'string' || sig.length !== want.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig)); } catch { return false; }
}

const CJK = /[\u3000-\u9fff\uf900-\ufaff]/;

/** 文件名清洗：去掉非法字符，控制长度，避免系统保留名 */
export function sanitizeName(name, maxLen = 60) {
  let s = String(name || '').replace(/[\u0000-\u001f\u007f]/g, '');
  s = s.replace(/[\\/:*?"<>|]/g, '_');
  s = s.replace(/[#%&{}$!'@+`=]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^[.\s]+|[.\s]+$/g, '');
  if (!s) s = '图片';
  // 按字符数截断（中文按 1 个算）
  const chars = Array.from(s);
  if (chars.length > maxLen) s = chars.slice(0, maxLen).join('').trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = s + '_';
  return s;
}

export const EXT_BY_MIME = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/gif': 'gif', 'image/bmp': 'bmp', 'image/avif': 'avif', 'image/heic': 'heic',
  'image/svg+xml': 'svg',
};

export function extFromUrl(u) {
  try {
    const p = new URL(u).pathname.toLowerCase();
    const m = p.match(/\.(jpe?g|png|webp|gif|bmp|avif|heic)$/);
    if (m) return m[1] === 'jpeg' ? 'jpg' : m[1];
    if (/wx_fmt=jpeg|wx_fmt=jpg/.test(u)) return 'jpg';
    if (/wx_fmt=png/.test(u)) return 'png';
    if (/wx_fmt=gif/.test(u)) return 'gif';
  } catch { /* ignore */ }
  return '';
}

/** 安全解析 JSON（容忍 HTML 转义、\x26 等） */
export function looseJsonParse(txt) {
  if (!txt) return null;
  let t = String(txt)
    .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'")
    .replace(/\\u002F/gi, '/').replace(/\\x26/gi, '&').replace(/\\u0026/gi, '&');
  try { return JSON.parse(t); } catch { /* continue */ }
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* ignore */ } }
  return null;
}

export function hasCJK(s) { return CJK.test(String(s || '')); }

export function log(...args) {
  console.log(new Date().toISOString(), ...args);
}
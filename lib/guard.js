// 外链安全校验：只允许公网 http(s)，防止被当作内网探测代理
import { isIP } from 'net';

const PRIVATE_V4 = [
  [/^10\./, 8], [/^127\./, 8], [/^169\.254\./, 16], [/^192\.168\./, 16],
  [/^172\.(1[6-9]|2\d|3[01])\./, 16], [/^0\./, 8], [/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, 16],
];

export function isPrivateIp(ip) {
  const v = isIP(ip);
  if (v === 4) return PRIVATE_V4.some(([re]) => re.test(ip)) || ip.startsWith('255.') || ip.startsWith('224.');
  if (v === 6) {
    const s = ip.toLowerCase();
    return s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe80');
  }
  return false;
}

const BAD_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/i;

export function isSafePublicUrl(u) {
  let url;
  try { url = new URL(u); } catch { return false; }
  if (!/^https?:$/.test(url.protocol)) return false;
  const port = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80);
  if (![80, 443].includes(port)) return false;
  const host = url.hostname.toLowerCase();
  if (!host) return false;
  if (BAD_HOST.test(host)) return false;
  if (isIP(host) && isPrivateIp(host)) return false;
  return true;
}
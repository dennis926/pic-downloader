import sharp from 'sharp';
import { fetchBuffer, sniffImage, PLATFORM_REFERER } from './net.js';
import { EXT_BY_MIME, extFromUrl } from './util.js';

const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/avif': 'avif', 'image/heic': 'heic' };

/**
 * 下载一张图片，返回 { buf, ext, mime }
 * fmt: 'keep' 保留原格式 | 'jpg' 统一转 JPG
 */
export async function downloadImage(url, { platform = 'generic', fmt = 'keep' } = {}) {
  const referer = PLATFORM_REFERER[platform] || '';
  const first = await fetchBuffer(url, { referer });
  let mime = sniffImage(first.buf) || first.type || '';
  let ext = MIME_EXT[mime] || extFromUrl(url) || 'jpg';

  if (fmt === 'jpg' && (ext === 'webp' || ext === 'avif' || ext === 'bmp')) {
    try {
      const out = await sharp(first.buf).rotate().jpeg({ quality: 92, mozjpeg: true }).toBuffer();
      return { buf: out, ext: 'jpg', mime: 'image/jpeg', converted: true };
    } catch { /* 转换失败就保留原格式 */ }
  }
  if (ext === 'gif' && fmt === 'jpg') {
    try {
      const out = await sharp(first.buf, { animated: false }).jpeg({ quality: 92 }).toBuffer();
      return { buf: out, ext: 'jpg', mime: 'image/jpeg', converted: true };
    } catch { /* ignore */ }
  }
  return { buf: first.buf, ext, mime: mime || EXT_BY_MIME[ext] || 'image/jpeg', converted: false };
}

export const MIME_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif' };
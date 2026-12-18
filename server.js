import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PORT, ROOT, signUrl, verifySig, sanitizeName, log, UA_DESKTOP } from './lib/util.js';
import { extractUrls, platformOf, platformName } from './lib/links.js';
import { parseXhs } from './lib/extractors/xhs.js';
import { parseDouyin } from './lib/extractors/douyin.js';
import { parseWechat } from './lib/extractors/wechat.js';
import { parseGeneric } from './lib/extractors/generic.js';
import { createJob, getJob, subscribe } from './lib/jobs.js';
import { downloadImage, MIME_BY_EXT } from './lib/download.js';
import { ExtractError } from './lib/errors.js';
import { isSafePublicUrl } from './lib/guard.js';
import { chromeVersionHint, availableMB } from './lib/browser.js';

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '64kb' }));
app.disable('x-powered-by');

const PUBLIC = path.join(ROOT, 'public');
app.use(express.static(PUBLIC, { maxAge: '1h', index: 'index.html' }));

// ---------- 限流（按 IP 的滑动窗口） ----------
const buckets = new Map();
function rateLimit(name, max, windowMs) {
  return (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = name + ':' + ip;
    const now = Date.now();
    const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) {
      return res.status(429).json({ ok: false, message: '操作太频繁，请稍等一会儿再试' });
    }
    arr.push(now);
    buckets.set(key, arr);
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) if (!v.length || now - v[v.length - 1] > 3600_000) buckets.delete(k);
}, 300_000).unref();

// ---------- 解析结果缓存 & 已签发图片地址（防内网探测、防止打包接口被滥用） ----------
const parseCache = new Map();          // key -> { value, ts }
const PARSE_TTL = 15 * 60 * 1000;
const issued = new Map();              // imageUrl -> ts
const ISSUED_TTL = 3 * 60 * 60 * 1000;

function cacheGet(key) {
  const v = parseCache.get(key);
  if (!v) return null;
  if (Date.now() - v.ts > PARSE_TTL) { parseCache.delete(key); return null; }
  return v.value;
}
function cacheSet(key, value) {
  if (parseCache.size > 500) parseCache.delete(parseCache.keys().next().value);
  parseCache.set(key, { value, ts: Date.now() });
}
function markIssued(urls) {
  const now = Date.now();
  for (const u of urls) issued.set(u, now);
  if (issued.size > 30000) {
    for (const [k, t] of issued) if (now - t > ISSUED_TTL) issued.delete(k);
  }
}
function isIssued(u) {
  const t = issued.get(u);
  if (!t) return false;
  if (Date.now() - t > ISSUED_TTL) { issued.delete(u); return false; }
  return true;
}

// ---------- 解析 ----------
async function parseOne(url) {
  const platform = platformOf(url);
  const started = Date.now();
  const cached = cacheGet(platform + '|' + url);
  if (cached) return { ok: true, item: { ...cached, cached: true, took: Date.now() - started } };
  try {
    let item;
    if (platform === 'xhs') item = await parseXhs(url);
    else if (platform === 'douyin') item = await parseDouyin(url);
    else if (platform === 'wechat') item = await parseWechat(url);
    else item = await parseGeneric(url);
    item.platformName = platformName(item.platform);
    item.took = Date.now() - started;
    const safeImages = item.images.filter((im) => isSafePublicUrl(im.url));
    if (safeImages.length !== item.images.length) {
      item.notice = [item.notice, `已过滤 ${item.images.length - safeImages.length} 张非公网图片`].filter(Boolean).join('；');
    }
    item.images = safeImages.map((im) => ({
      ...im,
      proxy: `/api/img?u=${encodeURIComponent(im.url)}&s=${signUrl(im.url)}`,
    }));
    if (!item.images.length) throw new ExtractError('EMPTY', '没有找到可下载的公网图片');
    markIssued(item.images.map((i2) => i2.url));
    cacheSet(platform + '|' + url, item);
    return { ok: true, item };
  } catch (e) {
    const code = e instanceof ExtractError ? e.code : 'PARSE_FAILED';
    const message = e instanceof ExtractError ? e.message : `解析失败：${String(e.message || e).slice(0, 120)}`;
    log('[parse] fail', platform, url, code, e.message);
    return { ok: false, error: { input: url, platform, platformName: platformName(platform), code, message } };
  }
}

async function runLimited(list, limit, fn) {
  const out = new Array(list.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (cursor < list.length) {
      const i = cursor++;
      out[i] = await fn(list[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

app.post('/api/parse', rateLimit('parse', 40, 60 * 60 * 1000), async (req, res) => {
  const text = String((req.body && req.body.text) || '').slice(0, 4000);
  const urls = extractUrls(text).slice(0, 6);
  if (!urls.length) {
    return res.status(400).json({ ok: false, message: '没有发现链接，请粘贴小红书 / 抖音 / 公众号的分享链接或整段分享文字' });
  }
  try {
    const results = await runLimited(urls, 2, parseOne);
    const items = results.filter((r) => r.ok).map((r) => r.item);
    const errors = results.filter((r) => !r.ok).map((r) => r.error);
    res.json({ ok: true, items, errors, count: items.reduce((n, i) => n + i.images.length, 0) });
  } catch (e) {
    log('[parse] fatal', e);
    res.status(500).json({ ok: false, message: '解析出错：' + String(e.message || e) });
  }
});

// ---------- 图片代理 / 单张下载 ----------
app.get('/api/img', async (req, res) => {
  const u = String(req.query.u || '');
  const s = String(req.query.s || '');
  if (!/^https?:\/\//i.test(u) || !verifySig(u, s) || !isSafePublicUrl(u)) return res.status(403).send('链接无效');
  const fmt = req.query.fmt === 'jpg' ? 'jpg' : 'keep';
  const dl = req.query.dl === '1';
  const platform = String(req.query.p || platformOf(u));
  try {
    const { buf, ext } = await downloadImage(u, { platform, fmt });
    res.set({
      'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream',
      'Cache-Control': 'private, max-age=600',
      'X-Content-Type-Options': 'nosniff',
    });
    if (dl) {
      const name = sanitizeName(req.query.name || '图片', 70) + '.' + ext;
      res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    }
    res.end(buf);
  } catch (e) {
    res.status(e.status && e.status >= 400 && e.status < 500 ? e.status : 502)
      .json({ ok: false, message: '图片下载失败：' + String(e.message || e) });
  }
});

// ---------- 打包下载 ----------
app.post('/api/zip', rateLimit('zip', 30, 60 * 60 * 1000), (req, res) => {
  const body = req.body || {};
  const items = Array.isArray(body.items) ? body.items : [];
  const clean = items
    .filter((i) => i && typeof i.url === 'string' && /^https?:\/\//i.test(i.url))
    .map((i) => ({
      url: i.url,
      name: String(i.name || '图片').slice(0, 100),
      platform: platformOf(i.url),
      seq: Number(i.seq) || 0,
    }));
  if (!clean.length) return res.status(400).json({ ok: false, message: '没有选中任何图片' });
  const allowed = clean.filter((i) => isSafePublicUrl(i.url) && isIssued(i.url));
  if (allowed.length !== clean.length) {
    return res.status(400).json({
      ok: false,
      message: `有 ${clean.length - allowed.length} 张图片的地址已过期或不允许下载，请重新解析后再试`,
    });
  }
  try {
    const job = createJob({ items: allowed, zipName: String(body.zipName || '图片'), fmt: body.fmt === 'keep' ? 'keep' : 'jpg' });
    res.json({ ok: true, jobId: job.id, total: job.total, zipName: job.zipName });
  } catch (e) {
    res.status(400).json({ ok: false, message: String(e.message || e) });
  }
});

app.get('/api/zip/:id/events', (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ ok: false, message: '任务不存在或已过期' });
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  subscribe(job, res);
});

app.get('/api/zip/:id/file', (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).send('任务不存在或已过期');
  if (job.state === 'running') return res.status(409).send('还在打包中，请稍候');
  if (!fs.existsSync(job.file)) return res.status(404).send('压缩包已过期，请重新下载');
  res.set({
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(job.zipName)}`,
  });
  fs.createReadStream(job.file).pipe(res);
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    uptime: Math.round(process.uptime()),
    ts: Date.now(),
    // 迁移到新机器后，这几项用来快速确认环境是否正确
    host: process.env.PUBLIC_HOST || null,
    port: PORT,
    node: process.version,
    chrome: chromeVersionHint(),
    display: process.env.DISPLAY || null,
    memAvailableMB: availableMB(),
  });
});

app.get('/api/platforms', (req, res) => {
  res.json({ ok: true, platforms: ['xhs', 'douyin', 'wechat', 'generic'] });
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ ok: false, message: '接口不存在' });
  res.sendFile(path.join(PUBLIC, 'index.html'));
});

app.use((err, req, res, next) => {
  log('[server] error', err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ ok: false, message: '服务器错误：' + String(err.message || err) });
});

process.on('unhandledRejection', (e) => log('[unhandledRejection]', e && e.message));
process.on('uncaughtException', (e) => log('[uncaughtException]', e && e.message));

const server = app.listen(PORT, '127.0.0.1', () => log(`server on http://127.0.0.1:${PORT}（站点 ${process.env.PUBLIC_HOST || '未设置 PUBLIC_HOST'}）`));
server.on('error', (e) => {
  log('[server] listen error', e.message);
  process.exit(1);
});
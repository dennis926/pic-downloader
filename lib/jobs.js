import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { ZipArchive } from 'archiver';
import { downloadImage } from './download.js';
import { ZIP_DIR, sanitizeName, log } from './util.js';

const jobs = new Map();
const TTL = 2 * 60 * 60 * 1000;   // 2 小时后清理
const MAX_ITEMS = 300;

export function createJob({ items, zipName, fmt = 'jpg' }) {
  if (!Array.isArray(items) || !items.length) throw new Error('没有要下载的图片');
  if (items.length > MAX_ITEMS) throw new Error(`一次最多打包 ${MAX_ITEMS} 张图片`);
  const id = crypto.randomBytes(9).toString('hex');
  const job = {
    id,
    createdAt: Date.now(),
    total: items.length,
    done: 0,
    failed: 0,
    bytes: 0,
    state: 'running',
    zipName: sanitizeName(zipName || '图片', 50) + '.zip',
    file: path.join(ZIP_DIR, id + '.zip'),
    items: items.map((it, i) => ({
      index: it.seq || i + 1,
      name: it.name || `图片-${String(i + 1).padStart(2, '0')}`,
      url: it.url,
      platform: it.platform || 'generic',
      status: 'pending',
      error: '',
      ext: '',
      size: 0,
    })),
    listeners: new Set(),
  };
  jobs.set(id, job);
  run(job, fmt).catch((e) => {
    job.state = 'error';
    job.error = e.message;
    emit(job);
    log('[job] failed', id, e.message);
  });
  return job;
}

export function getJob(id) {
  return jobs.get(id) || null;
}

function publicJob(job) {
  return {
    id: job.id,
    state: job.state,
    total: job.total,
    done: job.done,
    failed: job.failed,
    bytes: job.bytes,
    zipName: job.zipName,
    error: job.error || '',
    items: job.items.map((i) => ({ name: i.name, status: i.status, error: i.error, ext: i.ext, size: i.size })),
  };
}

function emit(job) {
  const payload = `data: ${JSON.stringify(publicJob(job))}\n\n`;
  for (const res of job.listeners) {
    try { res.write(payload); } catch { job.listeners.delete(res); }
  }
}

export function subscribe(job, res) {
  job.listeners.add(res);
  res.write(`data: ${JSON.stringify(publicJob(job))}\n\n`);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* ignore */ } }, 15000);
  res.on('close', () => { clearInterval(ping); job.listeners.delete(res); });
}

async function run(job, fmt) {
  const output = fs.createWriteStream(job.file);
  const archive = new ZipArchive({ zlib: { level: 0 } });
  const pending = new Map();
  archive.on('entry', (entry) => {
    const p = pending.get(entry.name);
    if (p) { pending.delete(entry.name); p.resolve(); }
  });
  const finished = new Promise((resolve, reject) => {
    output.on('close', resolve);
    archive.on('error', (e) => { for (const p of pending.values()) p.reject(e); pending.clear(); reject(e); });
    output.on('error', reject);
  });
  archive.pipe(output);
  const used = new Set();

  const addFile = (buf, name) => new Promise((resolve, reject) => {
    pending.set(name, { resolve, reject });
    archive.append(buf, { name });
    // 兜底：极端情况下 entry 事件缺失，不让任务永远挂住
    const timer = setTimeout(() => {
      const p = pending.get(name);
      if (p) { pending.delete(name); p.resolve(); }
    }, 60000);
    timer.unref?.();
  });

  let cursor = 0;
  const worker = async () => {
    while (cursor < job.items.length) {
      const item = job.items[cursor++];
      item.status = 'downloading';
      emit(job);
      try {
        const { buf, ext } = await downloadImage(item.url, { platform: item.platform, fmt });
        let base = sanitizeName(item.name, 70);
        let fname = `${base}.${ext}`;
        let n = 2;
        while (used.has(fname.toLowerCase())) { fname = `${base}(${n++}).${ext}`; }
        used.add(fname.toLowerCase());
        await addFile(buf, fname);
        item.status = 'done';
        item.ext = ext;
        item.size = buf.length;
        item.name = base;
        job.bytes += buf.length;
        job.done += 1;
      } catch (e) {
        item.status = 'failed';
        item.error = friendlyError(e);
        job.failed += 1;
        job.done += 1;
      }
      emit(job);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await archive.finalize();
  await finished;
  if (job.done >= job.total) {
    job.state = job.failed === job.total ? 'error' : 'done';
    if (job.state === 'error') job.error = '所有图片都下载失败了';
  }
  emit(job);
  log('[job] done', job.id, `${job.done - job.failed}/${job.total}`, job.bytes);
}

function friendlyError(e) {
  const msg = String(e && e.message || e);
  if (/HTTP 403/.test(msg)) return '图片拒绝访问（403），可能已过期';
  if (/HTTP 404/.test(msg)) return '图片不存在（404），可能已被删除';
  if (/HTTP 5\d\d/.test(msg)) return '图片服务器出错，请稍后重试';
  if (/timeout|abort/i.test(msg)) return '下载超时';
  if (/大小上限/.test(msg)) return '图片太大（超过 30MB）';
  if (/不是图片/.test(msg)) return '返回的不是图片';
  return msg.slice(0, 80) || '下载失败';
}

// 定时清理过期压缩包
setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (now - job.createdAt > TTL) {
      try { if (fs.existsSync(job.file)) fs.unlinkSync(job.file); } catch { /* ignore */ }
      jobs.delete(id);
    }
  }
}, 10 * 60 * 1000).unref();
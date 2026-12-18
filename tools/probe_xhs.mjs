// 探针：验证「网页版复制的裸链接（无 xsec_token）」能否解析
// 用法：node tools/probe_xhs.mjs <noteIdOrUrl> [more...]
import { withPage } from '../lib/browser.js';
import { sleep } from '../lib/util.js';

const args = process.argv.slice(2);
const ids = args.length ? args : ['6b0e6846000000002c03303b'];

const STATE = () => {
  try {
    const s = window.__INITIAL_STATE__;
    const nd = s && s.note && s.note.noteDetailMap;
    if (!nd) return { has: false, keys: s ? Object.keys(s) : [] };
    const id0 = Object.keys(nd)[0];
    const n = (nd[id0] || {}).note || {};
    return {
      has: true,
      id: id0,
      title: (n.title || '').slice(0, 40),
      desc: (n.desc || '').slice(0, 60),
      images: (n.imageList || []).length,
      type: n.type,
      firstUrl: ((n.imageList || [])[0] || {}).urlDefault || '',
    };
  } catch (e) { return { has: false, err: String(e) }; }
};

const variants = (id) => [
  `https://www.xiaohongshu.com/discovery/item/${id}`,
  `https://www.xiaohongshu.com/explore/${id}`,
  `https://www.xiaohongshu.com/discovery/item/${id}?xsec_source=pc_share`,
  `https://www.rednote.com/discovery/item/${id}`,
  `https://www.rednote.com/explore/${id}`,
];

for (const raw of ids) {
  const id = (String(raw).match(/[0-9a-f]{24}/i) || [raw])[0];
  const list = /^https?:/i.test(raw) ? [raw] : variants(id);
  for (const url of list) {
    const r = await withPage(async (page) => {
      let navErr = '';
      try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 }); }
      catch (e) { navErr = String(e.message).slice(0, 60); }
      await sleep(3000);
      const finalUrl = page.url();
      const st = await page.evaluate(STATE).catch(() => ({ has: false }));
      const text = await page.evaluate(() => document.body ? document.body.innerText.slice(0, 200).replace(/\s+/g, ' ') : '').catch(() => '');
      const html = await page.evaluate(() => document.documentElement.outerHTML.length).catch(() => 0);
      return { finalUrl, st, text, html, navErr };
    });
    console.log(JSON.stringify({ url, ...r }, null, 0));
  }
}
process.exit(0);
import { fetchText } from '../net.js';
import { ExtractError } from '../errors.js';

function stripTags(s) {
  return String(s || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

function pick(html, re) {
  const m = html.match(re);
  return m ? stripTags(m[1]) : '';
}

export async function parseWechat(rawUrl) {
  let res;
  try { res = await fetchText(rawUrl, { timeout: 25000 }); }
  catch (e) { throw new ExtractError('TIMEOUT', '打开公众号文章超时，请稍后再试'); }

  const html = res.text || '';
  if (!html || html.length < 500) throw new ExtractError('WX_LIMIT', '公众号文章打不开（可能已删除或需要验证）');
  if (/环境异常|完成验证后即可继续访问|该内容已被发布者删除|此内容因违规无法查看/.test(html)) {
    throw new ExtractError('WX_LIMIT', '公众号要求验证或该文章已被删除，无法读取');
  }
  if (!/id="js_content"/i.test(html)) {
    if (/参数错误|链接已失效|访问的页面不存在/i.test(html)) {
      throw new ExtractError('INVALID_LINK', '这个公众号链接已失效，请在文章页右上角「⋯」重新复制链接');
    }
    throw new ExtractError('WX_LIMIT', '没有读到公众号文章正文，可能需要在微信里打开或链接不完整');
  }

  const title = pick(html, /<h1[^>]*id="activity-name"[^>]*>([\s\S]*?)<\/h1>/i)
    || pick(html, /<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i)
    || pick(html, /<title>([\s\S]*?)<\/title>/i)
    || '公众号文章';
  const author = pick(html, /<[^>]*id="js_name"[^>]*>([\s\S]*?)<\/[a-z]+>/i)
    || pick(html, /var nickname = "([^"]*)"/i)
    || pick(html, /<meta[^>]+property="og:article:author"[^>]+content="([^"]*)"/i);

  // 只取正文区块，避免把页面装饰图（二维码、头像）算进去
  const start = html.search(/id="js_content"/i);
  let body = start > 0 ? html.slice(start) : html;
  const end = body.search(/id="js_pc_qr_code"|class="rich_media_tool"|<script/i);
  if (end > 1000) body = body.slice(0, end);

  const urls = [];
  const push = (u) => {
    if (!u) return;
    let s = u.trim().replace(/&amp;/g, '&');
    if (!/^https?:\/\//i.test(s)) {
      if (s.startsWith('//')) s = 'https:' + s; else return;
    }
    if (/^data:/i.test(s) || /\.svg(\?|$)/i.test(s)) return;
    if (!/qpic\.cn|qlogo\.cn|mmbiz\.|wx\.qq\.com|res\.wx/.test(s) && !/\.(jpe?g|png|gif|webp)(\?|$)/i.test(s)) return;
    if (!urls.includes(s)) urls.push(s);
  };

  const imgTags = body.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgTags) {
    const ds = tag.match(/data-src="([^"]+)"/i) || tag.match(/data-original="([^"]+)"/i)
      || tag.match(/data-backsrc="([^"]+)"/i) || tag.match(/\ssrc="([^"]+)"/i);
    if (ds) push(ds[1].replace(/&amp;/g, '&'));
  }

  const images = urls.map((u, i) => ({ url: u, w: 0, h: 0, index: i + 1 }));
  if (!images.length) throw new ExtractError('EMPTY', '这篇文章正文里没有图片');

  return {
    platform: 'wechat',
    id: 'wechat:' + (rawUrl.split('/s/')[1] || Math.random().toString(36).slice(2)),
    title: title.slice(0, 80),
    author,
    sourceUrl: rawUrl,
    resolvedUrl: res.url || rawUrl,
    kind: 'article',
    notice: '',
    images,
    extra: { status: res.status },
  };
}
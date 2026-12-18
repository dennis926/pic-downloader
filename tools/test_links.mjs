// 链接识别回归测试：node tools/test_links.mjs
import { extractUrls, platformOf, xhsNoteId } from '../lib/links.js';

const cases = [
  {
    name: '小红书网页版整段分享文字（带 xsec_token）',
    text: '77 这篇笔记真好看\nhttps://www.xiaohongshu.com/discovery/item/6b0e6846000000002c03303b?xsec_token=CByzB3jx7Qh6rGN1vFC-8bkEM7t0FGatyTHmDz8nPUFg=&xsec_source=pc_share 复制本条信息，打开【小红书】App查看精彩内容！',
    want: 'https://www.xiaohongshu.com/discovery/item/6b0e6846000000002c03303b?xsec_token=CByzB3jx7Qh6rGN1vFC-8bkEM7t0FGatyTHmDz8nPUFg=&xsec_source=pc_share',
  },
  {
    name: '网页版地址栏复制（pc_feed）',
    text: 'https://www.xiaohongshu.com/explore/683e8f9a000000002202fed1?xsec_token=ABabc123&xsec_source=pc_feed',
    want: 'https://www.xiaohongshu.com/explore/683e8f9a000000002202fed1?xsec_token=ABabc123&xsec_source=pc_feed',
  },
  {
    name: '链接后紧跟中文句号',
    text: '看这个 https://www.xiaohongshu.com/discovery/item/6b0e6846000000002c03303b?xsec_token=ABC=&xsec_source=pc_share。',
    want: 'https://www.xiaohongshu.com/discovery/item/6b0e6846000000002c03303b?xsec_token=ABC=&xsec_source=pc_share',
  },
  {
    name: '链接后紧跟中文问句（不应吞掉问号后的中文）',
    text: 'https://www.xiaohongshu.com/explore/683e8f9a000000002202fed1?xsec_token=ABC 这个能下吗？',
    want: 'https://www.xiaohongshu.com/explore/683e8f9a000000002202fed1?xsec_token=ABC',
  },
  {
    name: '公众号文章带 #wechat_redirect',
    text: 'https://mp.weixin.qq.com/s/4yHArSoqKwGnHozFTJEHjw#wechat_redirect 好文',
    want: 'https://mp.weixin.qq.com/s/4yHArSoqKwGnHozFTJEHjw#wechat_redirect',
  },
  {
    name: '抖音 modal_id 链接',
    text: 'https://www.douyin.com/user/MS4wLjAB?modal_id=7668299666311970405',
    want: 'https://www.douyin.com/user/MS4wLjAB?modal_id=7668299666311970405',
  },
  {
    name: 'HTML 转义 &amp;',
    text: 'https://www.xiaohongshu.com/discovery/item/6b0e6846000000002c03303b?xsec_token=ABC&amp;xsec_source=pc_share',
    want: 'https://www.xiaohongshu.com/discovery/item/6b0e6846000000002c03303b?xsec_token=ABC&xsec_source=pc_share',
  },
  {
    name: '零宽字符',
    text: '\u200bhttps://www.xiaohongshu.com/explore/683e8f9a000000002202fed1?xsec_token=AB\u200bC',
    want: 'https://www.xiaohongshu.com/explore/683e8f9a000000002202fed1?xsec_token=ABC',
  },
  {
    name: '尾部反引号/括号',
    text: '见（https://xhslink.com/a/uV9lbqO5OHTfb）',
    want: 'https://xhslink.com/a/uV9lbqO5OHTfb',
  },
  {
    name: '短链末尾粘连问号',
    text: 'https://xhslink.com/a/uV9lbqO5OHTfb?',
    want: 'https://xhslink.com/a/uV9lbqO5OHTfb',
  },
];

let fail = 0;
for (const c of cases) {
  const got = extractUrls(c.text);
  const ok = got.length === 1 && got[0] === c.want;
  if (!ok) {
    fail++;
    console.log(`✗ ${c.name}\n   期望: ${c.want}\n   实际: ${JSON.stringify(got)}`);
  } else {
    console.log(`✓ ${c.name}`);
  }
}

// 平台与 id 识别
const idCases = [
  ['https://www.xiaohongshu.com/explore/683e8f9a000000002202fed1?xsec_token=A', 'xhs', '683e8f9a000000002202fed1'],
  ['https://www.xiaohongshu.com/discovery/item/6b0e6846000000002c03303b', 'xhs', '6b0e6846000000002c03303b'],
  ['https://www.rednote.com/explore/683e8f9a000000002202fed1', 'xhs', '683e8f9a000000002202fed1'],
  ['https://xhslink.com/a/abc', 'xhs', ''],
  ['https://mp.weixin.qq.com/s/xyz', 'wechat', ''],
  ['https://www.douyin.com/note/7668299666311970405', 'douyin', ''],
];
for (const [u, p, id] of idCases) {
  const gp = platformOf(u);
  const gi = p === 'xhs' ? xhsNoteId(u) : '';
  const ok = gp === p && gi === id;
  if (!ok) { fail++; console.log(`✗ 识别 ${u} → ${gp}/${gi}，期望 ${p}/${id}`); }
  else console.log(`✓ 识别 ${u} → ${gp}`);
}

console.log(fail ? `\n${fail} 项失败` : '\n全部通过');
process.exit(fail ? 1 : 0);
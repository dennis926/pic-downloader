# 拾图 pic.needai.ren · 项目说明

> 完整技术细节见 [TECH-MANUAL.md](TECH-MANUAL.md)；改代码前先看 [MAINTENANCE.md](MAINTENANCE.md)。

## 是什么
一个在线小工具：粘贴小红书 / 抖音图文 / 微信公众号文章（也支持任意网页）的链接，抓取文章里的图片，预览、勾选后批量下载。
线上地址：https://pic.needai.ren/ （HTTP 自动 301 到 HTTPS）

## 技术栈与部署位置
| 项 | 值 |
|---|---|
| 代码目录 | `/www/wwwroot/pic.needai.ren` |
| 前端静态 | `public/index.html`、`public/app.css`、`public/app.js`（原生 HTML/CSS/JS，无构建） |
| 后端 | `server.js`（Node v22 + Express 4），`lib/` 下按职责拆分 |
| 进程 | systemd 单元 `pic-needai.service`，`xvfb-run + node`，监听 `127.0.0.1:3005` |
| 应用日志 | `/www/wwwlogs/pic-needai-app.log` |
| Nginx 站点 | `/www/server/panel/vhost/nginx/pic.needai.ren.conf`（宝塔站点 id=18） |
| 访问日志 | `/www/wwwlogs/pic.needai.ren.log` / `.error.log` |
| 证书 | Let's Encrypt ECC，`/www/server/panel/vhost/cert/pic.needai.ren/`，acme.sh 自动续期 |
| 运行时数据 | `data/zips/`（临时压缩包，2 小时清理）、`data/cache/`、`.state/secret.key`（图片地址签名密钥） |

## 关键设计（接手必读）
1. **三个平台都必须用真浏览器渲染**：小红书和抖音的图片地址是 JS 渲染后才出现在 DOM / `__INITIAL_STATE__` 里的，纯 curl 拿不到。用 `puppeteer-core` 驱动本机 Playwright 自带的 Chromium（`/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`）。
   - 小红书：优先读 `window.__INITIAL_STATE__.note.noteDetailMap`（图片最全、无水印）。
   - 抖音：读 `[data-e2e="note-detail"]` 里的 `aweme-images` 图片，用 `tos-cn-` 后的资源 ID 去重（同一张图有多个尺寸变体，只会渲染成多张缩略图）。抖音动态图集里多张图会**同时**出现在 DOM（DOM 里 40 张图对应 40 张 notice），所以按资源 ID 去重即可。
   - **抖音必须用 headful（Xvfb 虚拟屏）**：headless shell 模式下抖音风控会返回空壳页面，拿不到任何图片。`xvfb-run` 已在 systemd 单元里。
2. **微信公众号不需要浏览器**：`mp.weixin.qq.com/s/...` 直接用 curl 抓 HTML，正文在 `id="js_content"` 里，图片在 `<img data-src>` 中。
3. **图片代理**：前端所有缩略图都走 `/api/img?u=<orig>&s=<签名>`，签名是 HMAC-SHA256(url, `.state/secret.key`)。这样避免跨域、避免平台 Referer 校验失败，也避免本站被当作任意地址代理。
4. **打包下载**：`POST /api/zip` 建任务 → `GET /api/zip/{id}/events`（SSE）推进度 → `GET /api/zip/{id}/file` 取 ZIP。视频/已删除/超过 30MB 的图会单独标记失败并给出中文原因，不整单失败。
5. **只接受公网 http(s)**：`lib/guard.js` 拦掉内网/回环/非常规端口，`/api/zip` 还要求图片地址必须是刚解析过的（`issued` 表，3 小时），防止被当成 SSRF 代理或通用下载器。
6. **解析结果缓存 15 分钟**，同一链接重复解析秒回。

## 支持与不支持
- 支持：小红书图文笔记（含 xhslink 短链、整段分享文案）、抖音图文笔记（`/note/<id>`）、微信公众号文章、任意静态网页图片。
- 抖音**视频**作品（`/video/<id>`）会在识别到链接形态时**立刻**返回明确提示“只提取图文作品”，不做无谓渲染（实测 0.0 秒返回）。
- 小红书**视频**笔记只提供封面图（平台本身不返回图集），会给出提示。
- 公众号假链接/失效链接单独返回 `INVALID_LINK`，而不是笼统的“没有图片”。

## 实践验证过的操作路径
1. 粘贴链接（或整段分享文案，含 emoji 也行）→ 识别平台标签 → 点「解析图片」。
2. 结果区按来源分组；图集默认全选。
3. 想挑图有两种勾选方式：点右上角 44px 圆圈，**或**点图放大后点底部的「勾选这张」按钮（手机上推荐后者）。
4. 底部条显示「已选 N 张 / 共 M 张」→ 点「下载设置」→ 选命名方式（如自定义名 + 编号，可实时预览前 3 个文件名）→ 打包成 ZIP 或逐张下载。
5. 进度面板显示百分比、已完成、体积、失败数与逐张状态；完成后点「下载压缩包」（桌面会自动开始）。

## 前端约定（改前端前必读）
1. `index.html` 里引用的 `app.css`/`app.js` 带 `?v=<内容哈希>`。**改完必须 `python3 deploy/hash_assets.py`**，否则老访客浏览器继续用 7 天长缓存的旧 JS（验收时容易被骗）。
2. `index.html` 由 Nginx 设为 `no-cache`，资源文件 7 天缓存 + 哈希破缓存。
3. 解析结果的处理规则：**每次解析以本次粘贴的链接为准**——若来源集合与上一次不同，会先清空旧结果与勾选，防止用户把上一篇的图一起打包。多链接一次粘贴仍整体保留。
4. 进度面板标题随状态变化（正在打包下载 / 打包完成 / 打包失败），别只在进度条上表达“结束”。
5. 手机端 ZIP 完成后**不自动跳转下载**，只给按钮；桌面端自动触发一次并在提示语里说明。

## 常被问到的行为细节
- **小红书链接必须整条粘**：网页版地址栏里的 `?xsec_token=…&xsec_source=pc_feed` 是访问凭证，剪掉只剩 `/discovery/item/<id>` 会被小红书拒绝（300031）。`lib/links.js` 早期版本把半角 `?` 当句尾标点，导致 query 被砍、报"已删除"——已修（2026-12-18），现按「原路径+原 query → 标准路径+原 query → 重配 xsec_source → 裸链接」依次尝试。
- 报错分类：缺 token → `XHS_TOKEN`（提示怎么重新复制）；token 过期/风控 → `XHS_LIMIT`；真删除或仅自己可见 → `XHS_EMPTY`。
- 回归测试：`node tools/test_links.mjs`（链接识别 10 例 + 平台/id 识别），改 `lib/links.js` 或 `lib/extractors/xhs.js` 后必跑。
- 0 张被勾选时，设置面板里的主按钮显示「请先选择图片」并 disabled。
- 页面底部有「使用说明与限额」区（`#usage`）：6 条链接 / 300 张 / 30MB / 40 次一小时 / 30 次一小时 / 3 小时，数字与代码一一对应，改限额时两边要同步（`server.js` rateLimit、`lib/jobs.js` MAX_ITEMS、`lib/net.js` MAX_BYTES、`ISSUED_TTL`、`slice(0,6)`）。
- 输入 8 条相同链接 → 识别为 1 条（去重），不是 8 条。
- 空输入点解析 → 「请先粘贴链接，或点击下方示例链接填入一条真实可用的链接」。

## 常用运维命令
```bash
systemctl status pic-needai          # 查看状态
systemctl restart pic-needai         # 重启（约 6 秒后可用）
tail -f /www/wwwlogs/pic-needai-app.log
nginx -t && /etc/init.d/nginx reload # 宝塔的 nginx 用 init.d，不是 systemctl
curl -s https://pic.needai.ren/api/health
```

## 已知边界
- 单次最多解析 6 条链接（小红书/抖音各占 2 个并发槽位，避免打满内存）。
- 单次最多打包 300 张图，单张上限 30MB。
- 抖音图片是 960×960 的 q75 webp（页面实际渲染出来的版本），不是原始大小；抖音没有公开原图直链。
- 小红书图片是 webp（`!nd_dft_wlteh_webp_3`）。选择"统一 JPG"时用 sharp 转码。
# 拾图 · 修改须知（动手前先看这一页）

> 这份文档记录「改哪里会牵动哪里」以及**已经踩过一次的坑**。技术细节看 [TECH-MANUAL.md](TECH-MANUAL.md)。

## 0. 三条铁律

1. **改前端 → 必跑 `python3 deploy/hash_assets.py`**，否则浏览器继续用 7 天缓存里的旧 `app.js`。
2. **改完必跑验证**：`node tools/test_links.mjs`（链接识别）+ `BASE=… bash tools/smoke.sh`（端到端）。没跑过不算改完。
3. **不要手工在生产目录里试 `bash deploy/install.sh`**（尤其不加 `SERVICE=` 时）——见 §3.1 的真实事故。

## 1. 改一个东西要同步改哪些地方（对照表）

| 你想改 | 必须一起改的位置 |
|---|---|
| **限额数字**（6 条 / 300 张 / 30MB / 40 次 / 30 次 / 3 小时） | ① `server.js`：`rateLimit('parse', 40, …)`、`rateLimit('zip', 30, …)`、`.slice(0, 6)`、`ISSUED_TTL` ② `lib/jobs.js`：`MAX_ITEMS`、`TTL` ③ `lib/net.js`：`MAX_BYTES` ④ `public/index.html` 的 `#usage` 静态文案（6 个 `.usage-item` + FAQ 里的数字）⑤ `README.md`「安全设计」「功能」里的数字 ⑥ `docs/TECH-MANUAL.md` §11。改完搜一遍旧数字确认没有漏网 |
| **命名规则 / 编号位数 / 起始序号 / 扩展名** | `public/app.js`：`DEFAULT_SETTINGS`、`computePlan`、`nameBase`、`zipBaseName`、`updatePreview`；后端只认前端传来的 `name`（`lib/jobs.js` 用 `sanitizeName(70)` 再清洗一次），不用改后端 |
| **前端文案** | `public/index.html`（静态）或 `public/app.js` 里的字符串；改完跑 `hash_assets.py` |
| **新增一个平台** | ① `lib/links.js`：`HOSTS` 加域名、`platformOf` 认得出来、必要时加 id 提取 ② 新建 `lib/extractors/<p>.js`，导出 `parseXxx(url)` 返回统一结构 `{platform,id,title,author,sourceUrl,resolvedUrl,kind,images[{url,w,h,index}],notice,extra}` ③ `server.js` 加 `else if (platform === '…') item = await parseXxx(url)` ④ `lib/net.js` `PLATFORM_REFERER` 加 Referer ⑤ `public/app.js` 的 `PLATFORM` 加中文名与 `cls`（`app.css` 里补 `.badge.b-<p>` 颜色）⑥ `server.js` `/api/platforms` ⑦ `public/index.html` 空态引导卡（可选）⑧ `README.md` 表格、`docs/TECH-MANUAL.md` §5 |
| **改小红书提取** | 改完必跑 `node tools/probe_xhs.mjs <noteId>` 看各候选地址的实际结果；`STATE_JS` 字段名、`blockedReason` 正则、`buildTargets` 顺序都在 `lib/extractors/xhs.js` |
| **改抖音提取** | 需要 headful 环境；改 `PAGE_JS` 的选择器后，用一条真实 `/note/` 链接手工验一遍数量（`N / M` 计数） |
| **改公众号提取** | 公众号不用浏览器，`fetchText` 抓 HTML；注意 `js_content` 截取边界与 `qpic.cn` 过滤白名单 |
| **端口 / 服务名** | `deploy/install.sh` 的 `PORT`/`SERVICE` 默认值、Nginx 的 `proxy_pass`、`docs/*.md` 里出现的 3005。**升级时别改端口**（会 502，见 §3.1） |
| **Nginx** | `/www/server/panel/vhost/nginx/pic.needai.ren.conf`：`/api/` 必须 `proxy_buffering off`（SSE）、超时 600s；静态 `.js/.css` 长缓存 + `index.html` no-cache；改完 `nginx -t && /etc/init.d/nginx reload`（本机 nginx 是 init.d 管理） |
| **静态资源缓存策略** | `public/index.html` 两处 `?v=` 由 `deploy/hash_assets.py` 生成，别手改 |
| **错误提示文案** | 对应提取器里的 `new ExtractError(code, msg)`；`lib/errors.js` 的 `ERR` 表同步（只是约定表）；`docs/TECH-MANUAL.md` §9 错误码表 |
| **依赖升级** | `npm audit --omit=dev`；`archiver` 是 ESM v8，用 `ZipArchive` 具名导入（见 §3.4） |

## 2. 已经踩过的坑（都是真实发生过的，别再踩）

### 2.1 前端改了不生效 → 忘了 `hash_assets.py`
`index.html` 是 no-cache，但 `app.js`/`app.css` 走 7 天长缓存 + `?v=` 破缓存。改完不重算哈希，老访客拿到的还是旧 JS，验收时会被骗（"我明明改了"）。
→ **每次改 `public/` 下的 css/js 后执行 `python3 deploy/hash_assets.py`，确认输出的哈希变了。**

### 2.2 链接识别有两份代码，必须同步
后端 `lib/links.js` 的 `extractUrls()` 和前端 `public/app.js` 的 `detectLinks()` 是**同一套规则的两个副本**（前端用来显示平台标签与"已识别 N 条"，后端才真正解析）。
历史事故：后端把 `?` 当句尾标点后修了，前端还留着旧正则，两边不一致。
→ **改任何一边的 URL 正则/尾标点剥离规则，必须两边一起改，并跑 `node tools/test_links.mjs`。**

### 2.3 小红书：`xsec_token` 不能丢，`xsec_source` 要跟 token 成对
- 网页版复制来的 `…?xsec_token=…&xsec_source=pc_feed` 是访问凭证；正则一旦把 `?` 当标点截断，就只剩裸链 → 小红书 300031 → 旧代码还把它误报成「笔记已删除」。
- `buildTargets` 的候选顺序是「原路径+原 query → 标准路径+原 query → 重配 pc_share → 重配 pc_feed → 裸链」，**别把顺序改乱**（token 与 source 不匹配会被拒）。
- 剥离尾部标点时**不能剥结尾的 `=`**（xsec_token 是 base64，常以 `=` 结尾）。
- `blockedReason` 里「当前笔记暂时无法浏览」属于 `restricted`，不是 `gone`；只有「笔记不存在 / 已删除 / 仅自己可见 / 300003」才是 `gone`。

### 2.4 抖音必须 headful
headless shell 下抖音返回空壳页（0 张图）。systemd 里用 `xvfb-run` 起虚拟屏，`lib/browser.js` 靠 `process.env.DISPLAY` 判断 `headless:false`。**别为了省内存去掉 xvfb-run**；本地跑也要 `xvfb-run -a -s "-screen 0 1280x900x24" node server.js`。

### 2.5 内存与浏览器常驻
Chrome 常驻 300–500MB。`lib/browser.js` 有三层保护：`MAX_PAGES=2` 页并发信号量、空闲 3 分钟自动关、解析前可用内存低于阈值（默认 500MB，`BROWSER_MIN_AVAIL_MB`）先关再开；抖音第一次没渲染出来会 `closeBrowser()` 重试一次。
→ **不要把 `MAX_PAGES` 调大**（会 OOM）；不要删掉 `ensureHeadroom`。

### 2.6 `archiver` v8 的 API 变了
- 必须 `import { ZipArchive } from 'archiver'`（旧版默认导出 `archiver('zip', …)` 已不是这个形态）。
- **`archive.append(buf, {name}, cb)` 的回调参数在 v8 不存在**——之前 `await addFile()` 因此永久挂住，ZIP 只有 1.7MB 却没有中央目录（`unzip -l` 报 End-of-central-directory 找不到）。现在的做法是监听 `archive.on('entry')` + `pending` Map + 60 秒兜底。改打包代码时保留这个机制。
- 用 `zlib: { level: 0 }`（图片本来就压缩过，再压只耗 CPU）。

### 2.7 解析出来的图片地址必须登记 `issued`
`POST /api/zip` 只接受 `isIssued(url)` 为真的地址（3 小时）。如果改了 `parseOne` 里生成 `item.images` 的流程（比如换了图片 URL 形式、重新拼了 query），**必须同时 `markIssued()` 新地址**，否则用户点打包会得到 400「地址已过期或不允许下载」。

### 2.8 错误分类别偷懒
此前所有失败都归为「已删除或暂时无法浏览」，用户误以为笔记被删。
→ 新失败场景要在提取器里**如实分类**（缺 token / 风控 / 已删除 / 视频作品 / 需要登录），文案要告诉用户下一步怎么做。宁可多一个错误码，也不要一句笼统的"失败"。

### 2.9 安装脚本：升级不换端口，别在生产上重跑默认服务名
- 真实事故：我在生产目录用**默认服务名**（`pic-downloader`，与线上 `pic-needai` 不同）跑了一次安装，脚本把它当成新服务：以为 3005 被"别人"占着 → 换到 3007；`PUBLIC_HOST` 被写成 `localhost` → Nginx 仍反代 3005 → **线上 502 约 3 分钟**。
- 现在脚本已修：同目录已装 → 升级模式，沿用原端口/原 `PUBLIC_HOST`/原日志路径；同目录已被别的服务名安装 → 明确提示正确命令。备份在 `.state/install-backup/<时间戳>/`。
- 教训：**在生产机上「验证脚本」也可能造成事故**。要验证就克隆一份到别的目录、用别的 `SERVICE=` 与端口。
- 曾经 `deploy/install.sh` 开头粘进了 3 行旧代码（shebang 被挤到第 3 行末尾），每次运行报两条 `command not found`，因为检查时用 `sed` 截掉了 stderr 一直没看见。→ **检查脚本要跑完整输出，不要只看中间几行。**

### 2.10 别把状态存到进程外
解析缓存、`issued`、打包任务都是进程内存。**重启即清空**（用户需要重新解析才能打包旧的解析结果）。这不是 bug，但改动时要意识到：任何"再加个缓存/队列"的方案都要先想清楚重启后怎么办。

## 3. 发布检查清单

```
[ ] git status 干净，改动已看 diff
[ ] node --check 改了哪些 js 就检查哪些；bash -n 改了 sh 就检查
[ ] 改前端 → python3 deploy/hash_assets.py（确认 ?v= 变了）
[ ] node tools/test_links.mjs → 全部通过
[ ] systemctl restart pic-needai && curl -s https://…/api/health → ok:true
[ ] BASE=https://… bash tools/smoke.sh → 全部通过（3 来源 / 打包 4 张 / unzip 正常）
[ ] 浏览器 390×844 手机宽度过一遍：无横向滚动、无控制台报错
[ ] 限额数字若改过：index.html + README + TECH-MANUAL + 代码 四处一致
[ ] git add -A && git commit；推送 GitHub
[ ] 在台账里记一笔（改了什么/为什么/验证证据/怎么回滚）
```

回滚：`git revert <commit>` → `systemctl restart pic-needai` → 若涉及前端记得重新 `hash_assets.py`。
整套卸载：`sudo bash deploy/install.sh --rollback`。

## 4. 不要做的事（反模式）

- ❌ 改 `public/app.css` 或 `app.js` 后不重算哈希。
- ❌ 把 `/api/img` 改成免签名，或去掉 `/api/zip` 的 `isIssued` 检查，或把 `app.listen(PORT, '127.0.0.1')` 改成 `0.0.0.0`。
- ❌ 把 `guard.js` 的白名单放宽（允许内网/非 80/443 端口）。
- ❌ 在 `lib/extractors/*` 里把异常吞掉返回空数组（前端会显示 0 张，用户不知道原因）——要 `throw new ExtractError(...)`。
- ❌ 为了"多抓几张"删掉 `generic.js` 的 `BAD_PATTERNS` 过滤或公众号的 `qpic.cn` 白名单（会把二维码/头像/图标算进去）。
- ❌ 把 `MAX_PAGES`、解析并发、打包 worker 调大（内存）；或去掉 `xvfb-run`（抖音空壳）。
- ❌ 在生产目录直接 `bash deploy/install.sh` 而不看 `--check` 的端口提示。
- ❌ 用 `systemctl reload nginx`（本机是 init.d 管理，请用 `/etc/init.d/nginx reload`）。
- ❌ 把 `.state/`、`data/`、`node_modules/` 提交进仓库（`.gitignore` 已排除，别 `git add -f`）。
- ❌ 为了消掉 `npm audit` 的 `archiver → minimatch` 告警而执行 `npm audit fix --force`（会降到 archiver 7，`ZipArchive` 用法直接报废；那条漏洞路径本项目不走）。

## 5. 发现新坑之后

把结论补到这一页（哪一类改动、踩了什么、正确做法），并在台账 `CHANGES/` 里留记录——下一个人（包括未来的你）不会再花一次时间。

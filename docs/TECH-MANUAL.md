# 拾图 · 技术手册

> 面向后续维护者：这份文档解释「它怎么跑起来的」「每个文件干什么」「改哪里会牵动哪里」。
> 部署与迁移看 [MIGRATION.md](MIGRATION.md)，改代码前先看 [MAINTENANCE.md](MAINTENANCE.md)，界面规格看 [FRONTEND-SPEC.md](FRONTEND-SPEC.md)。

## 1. 一句话与边界

粘贴一条链接（或整段分享文案）→ 后端解析出文章里的图片列表 → 前端预览、勾选 → 按命名规则打包成 ZIP 或逐张下载。

- 需要登录才能看的、视频作品（抖音 `/video/`）、付费/私密内容：不支持。
- 不做账号体系、不存用户数据、不依赖数据库。所有状态都在**进程内存**里，重启即清空。
- 不调用任何大模型或第三方 API；没有需要填的 key。唯一的密钥是自己生成的 HMAC 签名密钥（见 §8）。

## 2. 技术栈与版本（实测）

| 层 | 选型 | 备注 |
|---|---|---|
| 后端 | Node.js 22（≥20 即可）+ Express 4 | `package.json` 写死 `"type": "module"`（ESM） |
| 浏览器自动化 | `puppeteer-core` 26 + 本机 Chromium | 不用 puppeteer 自带下载，靠 `CHROME_PATH` / 候选路径找（`lib/browser.js`） |
| 图片处理 | `sharp` 0.35 | webp/avif/bmp/gif → jpeg（仅「统一 JPG」时） |
| 打包 | `archiver` 8 | **ESM 具名导入 `ZipArchive`**，且以 `zlib.level: 0` 存储（图片已压缩，不再压） |
| 前端 | 原生 HTML/CSS/JS 三文件 | 无框架、无构建、无 CDN；`app.css`/`app.js` 带 `?v=<内容哈希>` 破缓存 |
| 反向代理 | Nginx（宝塔面板管理） | 80→443、`/api/` 反代到 `127.0.0.1:3005`、SSE 关闭缓冲 |
| 进程守护 | systemd `pic-needai.service` | `xvfb-run -a … node server.js`，`Restart=always` |

## 3. 部署拓扑与请求链路

```
 公网 ──HTTPS──► Nginx :443 (pic.needai.ren)
                   ├── 静态文件  public/  (index.html no-cache；app.js/app.css ?v= 缓存 7 天)
                   └── /api/  ──► 127.0.0.1:3005 (node server.js)
                                     │
                                     ├── /api/parse ──► lib/extractors/*  ──► chromium (puppeteer-core, xvfb DISPLAY)
                                     ├── /api/img   ──► fetch 原站 CDN（带 Referer）──► sharp 转码
                                     ├── /api/zip   ──► lib/jobs.js（3 worker）──► data/zips/<id>.zip
                                     └── /api/zip/:id/events (SSE) ──► 浏览器
```

- 后端**只监听 `127.0.0.1`**（`server.js` 末尾 `app.listen(PORT, '127.0.0.1')`），公网只能经 Nginx。
- `app.set('trust proxy', true)`：限流用 `req.ip`，实际来自 Nginx 传的 `X-Forwarded-For`。
- 同一个 Node 进程里：内存缓存、打包任务、浏览器单例、限流桶全部共享。**多实例部署会各自为政**（缓存/任务/签名密钥不共享），除非把 `issued`/缓存外置——目前不支持。

## 4. 代码地图

```
server.js                  HTTP 入口：路由、限流、解析缓存、issued 登记、静态资源、错误兜底
lib/
  util.js                  ROOT/DATA_DIR/PORT、签名 signUrl/verifySig、sanitizeName、UA、log、扩展名映射
  links.js                 extractUrls（链接识别）、platformOf（平台判定）、xhsNoteId、douyinTarget、isShortLink
  errors.js                ExtractError 类 + ERR 码表（部分错误在提取器里就地抛，见 §9）
  guard.js                 isSafePublicUrl：只放行公网 http(s) + 80/443
  net.js                   request/fetchText/fetchBuffer（超时、30MB 上限、类型校验）、sniffImage（文件头）
  download.js              downloadImage(url,{platform,fmt})：抓图 + 按需转 JPG
  jobs.js                  ZIP 任务表、3 并发 worker、SSE 广播、2 小时清理
  browser.js               浏览器单例、页并发 MAX_PAGES=2、waitFor、内存水位保护、空闲释放、chromePath 探测
  extractors/
    xhs.js                 小红书：候选地址 buildTargets → 真浏览器 → 读 __INITIAL_STATE__
    douyin.js              抖音：短链解析 → 真浏览器渲染 → 读 DOM aweme-images
    wechat.js              公众号：纯 HTTP 抓 HTML → 读 #js_content 里 <img data-src>
    generic.js             任意网页：HTTP 抓 <img>/og:image，图少于 2 张时浏览器兜底
public/
  index.html               结构（含 #usage 限额说明区；引用带 ?v= 的 css/js）
  app.css                  全部样式（深色轻奢、移动端优先，断点 559/640/700/820/880/1120）
  app.js                   全部前端逻辑（state 单对象 + 直接 DOM 操作，无框架）
  favicon.svg
deploy/
  install.sh               一键安装/升级/回滚（端口避让、失败回滚、备份、flock）
  pic-needai.service       生产 systemd 单元（模板，安装脚本会用变量重写）
  hash_assets.py           重算 index.html 里的 ?v= 哈希（改前端后必跑）
  README.md                本机运维速查
  dev-probes/*.mjs         开发期探针（内存水位、UI 几何）
docs/                      本手册、修改须知、迁移、前端规格、截图
tools/
  smoke.sh                 端到端冒烟（线上或本机 BASE=…）
  test_links.mjs           链接识别回归（10 例链接 + 6 例平台/id），改 links.js 必跑
  probe_xhs.mjs            小红书排查探针（试 5 种地址形式并打印状态）
```

## 5. 一次「解析」的完整链路

```
POST /api/parse {text}
 1. text 截断到 4000 字符 → extractUrls() 取出最多 6 条 URL
 2. 2 个并发 worker → parseOne(url)
      platformOf(url) → xhs | douyin | wechat | generic
      命中解析缓存（key = platform|url，15 分钟）→ 直接返回（item.cached=true）
      否则调对应提取器 → item = { platform, id, title, author, sourceUrl, resolvedUrl, kind, images[], notice, ... }
 3. 统一收口：
      isSafePublicUrl 过滤非公网图片（并写 notice「已过滤 N 张非公网图片」）
      每张图补 proxy = /api/img?u=<encodeURIComponent(url)>&s=<HMAC 前 20 位>
      图片为 0 → 抛 ExtractError('EMPTY')（记为 errors[]）
      markIssued(图片 url)   // 3 小时内允许打包
      写解析缓存
 4. 响应 { ok:true, items:[…], errors:[…], count:总图片数 }
```

要点：

- **单条失败不影响其它条**：`errors[]` 里带 `{input, platform, platformName, code, message}`。
- `proxy` 里的签名只跟**原始图片 URL** 绑定，不带时间戳（过期由 `issued` 表管，不依赖签名过期）。
- 解析结果缓存 15 分钟、最多 500 条（超了删最早插入的一条）。
- 前端每次解析后若「来源 id 集合」与上次不同会先清空旧结果（`addResults`），避免两篇文章混在一起被打包。

### 5.1 小红书 `lib/extractors/xhs.js`

- 短链 `xhslink.com / xhslink.cn`：用浏览器跟随跳转拿到带 `xsec_token` 的笔记地址（最多等 6 秒）。
- 从 URL 提 24 位 hex 笔记 id；`buildTargets` 生成候选地址并**依次尝试**：
  1. 原路径 + 原 query（`xsec_token` 与 `xsec_source` 成对保留）
  2. 标准路径 `/discovery/item/<id>` + 原 query
  3. 同路径 + 重新配 `xsec_source=pc_share` / `pc_feed`
  4. 裸链 `/discovery/item/<id>`
- 页面内 `STATE_JS` 读 `window.__INITIAL_STATE__.note.noteDetailMap` 第一个 key 的 `note`：标题/描述/作者/`imageList`（优先 `urlDefault`，其次 `infoList` 里 `imageScene === 'WB_DFT'` 的 `url`），必要时取视频地址 `video.media.stream.h264[0].masterUrl`。
- 等待策略：`waitFor` 15 秒（600ms 轮询）→ 没等到就滚 600px 再等 6 秒。
- 失败归因 `blockedReason(text)`，优先级 `gone(4) > restricted(3) > login(2) > empty(1)`；最终映射：
  - `gone` → `XHS_EMPTY`「可能已删除，或作者设成了仅自己可见」
  - `login` → `XHS_TOKEN`「要求登录后才能查看…」
  - 没有 token → `XHS_TOKEN`「这个链接里没有 xsec_token：…从地址栏复制完整链接」
  - 其它（含 300031/300011 风控）→ `XHS_LIMIT`「风控拦截 300031：token 可能已过期」
- 视频笔记 `kind='video'`，只给封面；`images.length<=1` 时写 `notice`。

### 5.2 抖音 `lib/extractors/douyin.js`

- **视频链接直接拒绝**：`/video/<id>` 或 `/share/video/…` → `DY_VIDEO`（不渲染，0 秒返回）。
- 短链 `v.douyin.com`：先 HTTP 跟随（看 `res.url` 或正文里第一条 douyin 链接），失败再用浏览器。
- 目标页 `https://www.douyin.com/note/<id>`，**必须 headful**（Xvfb；`DISPLAY` 存在时 `headless:false`）。
- `PAGE_JS` 在 `[data-e2e="note-detail"]` 里取所有 `img`，只留 URL 含 `aweme-images` 的，按 `/tos-cn-<x>/<resId>` 去重（同一张图多个尺寸变体，会重复出现）；同时读正文里的 `N / M` 计数和 `document.title` 作为标题。
- 轮询 16 次 × 900ms：`urls.length >= counter` 或连续 2 次数量不变就停。
- 首次「没渲染出来」（`DY_LIMIT`）会 `closeBrowser()` 后重试**一次**（多半是常驻浏览器内存涨了）。

### 5.3 微信公众号 `lib/extractors/wechat.js`

- 纯 HTTP（`fetchText`，25 秒超时），不需要浏览器。
- 校验：正文 < 500 字符 → `WX_LIMIT`；出现「环境异常/完成验证/已被发布者删除/违规」→ `WX_LIMIT`；没有 `id="js_content"` 时区分 `INVALID_LINK`（参数错误/链接失效）与 `WX_LIMIT`。
- 标题：`h1#activity-name` → `og:title` → `<title>`；作者：`#js_name` → `var nickname = "…"` → `og:article:author`。
- 只截取 `id="js_content"` 到 `id="js_pc_qr_code"` / `class="rich_media_tool"` / `<script>` 之间的正文，取 `data-src`（优先）`/data-original/data-backsrc/src`。
- 过滤：`data:`、`.svg`、以及既不在 `qpic.cn|qlogo.cn|mmbiz.|wx.qq.com|res.wx` 又不带图片扩展名的地址（挡二维码/头像等装饰图）。

### 5.4 任意网页 `lib/extractors/generic.js`

- HTTP 抓取（20 秒，失败不抛错）；标题 `og:title` → `<title>`；图片来自 `data-src / data-original / data-lazy-src / srcset / src` + `og:image`，相对地址用最终 URL 补全，`BAD_PATTERNS`（logo/avatar/icon/qrcode/sprite/emoji/placeholder/1x1…）过滤。
- 少于 2 张时用浏览器兜底：等 2.5 秒、滚 1200px、再等 1.2 秒，取 `naturalWidth>=300 && naturalHeight>=200` 的 `<img>`。
- 最多 150 张；只有 1 张时写 `notice`。

## 6. 一次「打包下载」的链路

```
POST /api/zip {items:[{url,name,platform,seq}], zipName, fmt}
  ├─ isSafePublicUrl(url) 且 isIssued(url) 全部通过，否则 400「有 N 张图片的地址已过期或不允许下载，请重新解析后再试」
  ├─ createJob()：items ≤ 300，id = randomBytes(9).hex（18 位），zipName = sanitizeName(50)+'.zip'
  └─ 立即返回 { ok, jobId, total, zipName }

后台 run()：
  ZipArchive({zlib:{level:0}}) → 写 data/zips/<id>.zip
  3 个 worker 并发：downloadImage → sanitizeName(70) → 重名加 (2)(3) → archive.append(buf,{name})
  每张完成/失败都 emit 一次（SSE）

GET /api/zip/:id/events  → text/event-stream，每 15 秒一行 ': ping'
   payload = {id,state,total,done,failed,bytes,zipName,error,items:[{name,status,error,ext,size}]}
GET /api/zip/:id/file
  running → 409；job 不存在/文件被清理 → 404；否则流式下载（Content-Disposition attachment）
```

- 状态机：`running` → `done`（至少一张成功）或 `error`（全部失败，error='所有图片都下载失败了'）。
- 失败原因映射 `friendlyError()`：403→「图片拒绝访问（403），可能已过期」；404→「图片不存在（404）」；5xx→「图片服务器出错」；timeout→「下载超时」；超 30MB→「图片太大（超过 30MB）」；非图片→「返回的不是图片」。
- 任务与 ZIP 文件 **2 小时后清理**（每 10 分钟扫一次）。
- 前端「逐张下载」不走 `/api/zip`，而是循环 `fetch(proxy + '&dl=1&name=…&fmt=…')` → Blob → `a[download]`，进度由前端本地维护。

## 7. 接口契约

| 方法与路径 | 入参 | 成功响应 | 失败 |
|---|---|---|---|
| `POST /api/parse` | JSON `{text}`（≤4000 字符，JSON body ≤64kb） | `{ok:true, items:[…], errors:[…], count}` | 400 无链接；429 限流；500 |
| `GET /api/img` | query `u`（原图 URL）、`s`（签名）、`fmt=jpg\|keep`、`dl=1`、`name`、`p`（平台，决定 Referer） | 图片二进制，`Cache-Control: private, max-age=600` | 403「链接无效」；4xx/502 JSON `{ok:false,message}` |
| `POST /api/zip` | `{items, zipName, fmt}` | `{ok:true, jobId, total, zipName}` | 400（无选中/超 300/地址未签发或过期）；429 |
| `GET /api/zip/:id/events` | — | SSE `data: <JSON>` + `: ping` | 404 |
| `GET /api/zip/:id/file` | — | ZIP 流（attachment） | 404 / 409 |
| `GET /api/health` | — | `{ok, uptime, ts, host, port, node, chrome, display, memAvailableMB}` | — |
| `GET /api/platforms` | — | `{ok:true, platforms:['xhs','douyin','wechat','generic']}` | — |
| 其它 `/api/*` | — | — | 404 JSON |
| 其它任意路径 | — | `public/index.html`（SPA 兜底） | — |

`items[]` 字段：`platform, platformName, id, title, author, sourceUrl, resolvedUrl, kind(images|video|article), videoUrl, desc, notice, images[{url,w,h,index,proxy,live?}], took, cached?`。

`errors[]` 字段：`input, platform, platformName, code, message`。

## 8. 安全设计（改代码时别拆掉）

| 机制 | 位置 | 作用 |
|---|---|---|
| 图片代理签名 | `util.signUrl`（HMAC-SHA256 前 20 位，密钥 `.state/secret.key`，0600，首次启动自动生成）；`/api/img` 先 `verifySig` | 别人不能拿本站当任意图片代理；签名只绑 URL，不需要过期时间 |
| 打包白名单 | `server.js` 的 `issued` Map（url→时间，TTL 3h） | 只有「刚解析出来」的地址才能打包，堵住「直接 POST 任意 URL」 |
| 只放公网 | `lib/guard.js`：仅 http/https、端口 80/443、拒绝 localhost/*.local/内网段/回环/IPv6 本地 | 防 SSRF 与内网探测 |
| 限流 | `rateLimit('parse', 40, 1h)`、`rateLimit('zip', 30, 1h)`，按 IP 滑动窗口 | 防滥用；返回 429「操作太频繁…」 |
| 暴露面 | 只监听 127.0.0.1；Nginx 加 HSTS / nosniff / X-Frame-Options / CSP；`.state/`、`data/` 在 `.gitignore` | — |
| 输入约束 | `express.json({limit:'64kb'})`；text 4000；URL 6 条；打包 300 张；单图 30MB | — |
| 文件名清洗 | `sanitizeName`：去控制字符与 `\ / : * ? " < >` 竖线等非法字符、去 `#%&{}$!'@+` 与 `=`、限长、Windows 保留名加 `_` | 防路径穿越 / 非法文件名 |
| 依赖安全 | 直接依赖只有 4 个（express / archiver / puppeteer-core / sharp） | `npm audit --omit=dev` 目前会报 3 个 moderate：`archiver → readdir-glob → minimatch`（DoS）。该路径只在「按 glob 打包目录」时用到，本项目只用 `archive.append(buffer,{name})`，不触达；修它需要降到 archiver 7（API 不同，会破坏 `ZipArchive` 用法），**不要为此降级**，等上游升级即可 |

**不要把 `/api/img` 改成免签名、不要把 `issued` 检查去掉、不要把监听改成 `0.0.0.0`**——这三处是安全边界。

## 9. 错误码表

| code | 触发 | 用户看到的文案（要点） |
|---|---|---|
| `INVALID_LINK` | 链接里抽不出笔记/作品 id；公众号链接失效 | 「没识别出内容，请检查是否复制完整」/「链接已失效，请重新复制」 |
| `XHS_TOKEN` | 链接缺 `xsec_token`，或页面要求登录 | 告诉用户从网页版地址栏复制完整链接，或用 App 分享 |
| `XHS_EXPIRED` | 小红书短链跳转失败 | 「短链已失效，请重新复制」 |
| `XHS_LIMIT` | 命中风控（300031/300011/安全限制） | 「token 可能已过期，请重新复制完整链接」 |
| `XHS_EMPTY` | 笔记已删除/仅自己可见/确实没有图 | 「可能已删除，或仅自己可见」/「没有图片」 |
| `DY_VIDEO` | 抖音 `/video/<id>` | 「只提取图文作品」（立即返回，不渲染） |
| `DY_EXPIRED` | 抖音短链解析失败 | 「短链已失效」 |
| `DY_LIMIT` | 抖音风控 / 页面没渲染出图（含重试一次后） | 「触发了风控验证」/「页面没有加载出图片」 |
| `WX_LIMIT` | 公众号需要验证 / 已删除 / 读不到正文 | 「公众号要求验证或该文章已被删除」 |
| `TIMEOUT` | 公众号抓取超时 | 「打开页面超时」 |
| `EMPTY` | 提取器没拿到任何图片；或被过滤后为空 | 「没有找到可下载的公网图片」 |
| `PARSE_FAILED` | 提取器抛了非 ExtractError 的异常（兜底） | 「解析失败：<原始信息前 120 字>」 |

新增错误：在对应提取器里 `throw new ExtractError('CODE', '中文文案')`，并在 `lib/errors.js` 的 `ERR` 表里登记（表用于文案约定，不是强校验）。

## 10. 状态、缓存与生命周期

| 状态 | 在哪 | 容量/时长 | 说明 |
|---|---|---|---|
| 解析缓存 | `server.js` `parseCache` | 15 分钟 / 500 条 | key = 平台 + `\|` + URL |
| 已签发图片 | `server.js` `issued` | 3 小时 / 超 3 万条才清理 | 决定能不能 `POST /api/zip`；也决定 `/api/img` 不被限（`/api/img` 不看 issued） |
| 限流桶 | `server.js` `buckets` | 1 小时窗口 | 每 5 分钟清理过期桶 |
| 打包任务 | `jobs` Map | 2 小时 | 到期删 ZIP 文件 |
| ZIP 文件 | `data/zips/<jobId>.zip` | 2 小时 | 重启进程后文件还在但 job 没了 → 404，前端提示重新打包 |
| 签名密钥 | `.state/secret.key` | 永久 | 删除后旧链接全部失效（重新解析即可） |
| 浏览器进程 | `lib/browser.js` | 空闲 3 分钟关；可用内存 <700MB 且空闲 >30s 也关；解析前可用内存 <500MB 先关再开 | 环境变量 `BROWSER_MIN_AVAIL_MB` 改阈值 |
| 前端勾选/设置 | 浏览器内存 + `localStorage['shitu.settings.v1']` | — | 只存下载设置（命名方式/位数/起始号/打包方式/格式） |

## 11. 并发与资源

| 项 | 值 | 位置 |
|---|---|---|
| 浏览器页并发 | 2（信号量 `MAX_PAGES`） | `lib/browser.js` |
| 同批链接解析并发 | 2 | `server.js` `runLimited(urls, 2, parseOne)` |
| ZIP 下载并发 | 3 个 worker | `lib/jobs.js` `run()` |
| 页面超时 | 默认 30s / 导航 45s / protocolTimeout 120s | `lib/browser.js` |
| 抓图超时 | 文本 20s（公众号 25s）/ 图片 25s | `lib/net.js`、各提取器 |
| 单图上限 | 30MB（`Content-Length` 或实际字节超了都拒绝） | `lib/net.js` `MAX_BYTES` |
| 接口限流 | 解析 40/h、打包 30/h（按 IP） | `server.js` |
| 单次解析 | 最多 6 条链接、文本 4000 字 | `server.js` |
| 单次打包 | 最多 300 张 | `lib/jobs.js` `MAX_ITEMS` |
| 前端每页渲染 | 150 张，超出「加载更多」 | `public/app.js` `PAGE` |
| 前端单源上限 | 通用网页 150 张 | `lib/extractors/generic.js` |

## 12. 前端要点（详见 FRONTEND-SPEC.md）

- 单一状态对象 `state = { items, errors, selected:Set, expanded, shown, settings, busy, stage, lb, run }`；`keyOf(item, im) = item.id + '#' + im.index` 作为勾选键。
- 入口：`index.html` → `app.js`（IIFE，无模块）。`doParse()` → `/api/parse` → `addResults()` → `renderResults()`。
- 命名规则（`computePlan`）：`mode=title` → `<标题>-<编号>`；`custom` → `<自定义或标题>-<编号>`；`seq` → `<编号>`；编号位数 2/3、起始号可调；`fmt=jpg` 时扩展名强制 jpg，否则按原 URL 猜。ZIP 名 `zipBaseName()`：自定义名 > 第一条标题 > 「图片」。
- 打包：`runZip()` 建任务 → `EventSource` 收 SSE → `renderProgress()`；完成后桌面自动点一次下载，手机只给按钮。
- 逐张：`runEach()` 循环 `fetch(proxy + '&dl=1…')` → Blob → `saveBlob()`。
- 设置持久化：`shitu.settings.v1`。限额说明是静态文案（`#usage`），与后端数字手工同步。
- 无障碍/移动端硬要求：输入框 16px（防 iOS 聚焦缩放）、点击区 ≥44px、`safe-area-inset`、无横向滚动。

## 13. 运行与运维

```bash
# 生产
systemctl status pic-needai
systemctl restart pic-needai          # 重启后约 5–6 秒可用
journalctl -u pic-needai -n 50 --no-pager
tail -f /www/wwwlogs/pic-needai-app.log
curl -s https://pic.needai.ren/api/health

# Nginx（本机由 init.d 管理，systemctl reload 会报 unit 未激活）
nginx -t && /etc/init.d/nginx reload

# 本地跑（不进 systemd）
PORT=3005 xvfb-run -a -s "-screen 0 1280x900x24" node server.js

# 验收
BASE=https://pic.needai.ren bash tools/smoke.sh
node tools/test_links.mjs
python3 deploy/hash_assets.py
npm audit --omit=dev
```

## 14. 排障手册

| 现象 | 先看什么 | 常见原因 / 处理 |
|---|---|---|
| 改了前端但页面没变 | `index.html` 里的 `?v=` 是否变了 | 忘了 `python3 deploy/hash_assets.py`；或浏览器缓存（硬刷新） |
| `/api/parse` 返回 429 | 同 IP 最近 1 小时调用次数 | 正常限流；等窗口滑过或重启进程（内存桶会清空） |
| 小红书报 `XHS_LIMIT` | 链接是否带 `xsec_token`、是否过期 | token 有有效期，让用户从网页版重新复制；本机是境外 IP，易被转 rednote.com 并偶发 300011 |
| 小红书报 `XHS_TOKEN` | 粘贴的 URL 里有没有 `?xsec_token=` | 用户只复制了 `/discovery/item/<id>` 部分 |
| 小红书报 `XHS_EMPTY` | 页面正文是否「当前笔记暂时无法浏览」/「已删除」 | blockedReason 已区分 gone/restricted；若拿不到页面文字会落到 empty |
| 抖音 `DY_LIMIT` | `DISPLAY` 是否设置、ps 里有没有 chrome | 必须 headful（systemd 里 `xvfb-run`）；内存不足时先释放再重试 |
| 抖音图片只有十几张 / 不全 | 页面 `N / M` 计数 | 轮询最多 16×900ms；图片多时可能没加载完——参考 `renderNote` 的 stable 判据 |
| 打包一直 0% / 卡住 | 应用日志有没有 `[job]`、`[server] error` | 下载超时 25s/张；zip 写失败看磁盘；`archiver` 的 entry 事件兜底 60s |
| 压缩包 404 | 任务是否超过 2 小时 | TTL 到了，重新打包；进程重启也会丢 job |
| `/api/zip` 400「地址已过期或不允许下载」 | 解析距今是否超过 3 小时 | 重新解析再打包 |
| 502 | `systemctl status pic-needai` | 后端没起来；看日志里 `EADDRINUSE` 或 Chromium 启动失败 |
| 浏览器启动失败 | `CHROME_PATH` 是否存在、`xvfb-run` 是否可用 | `--check` 会体检；`/api/health` 的 `chrome` 字段会显示找到的路径或错误 |
| 内存吃紧 | `/api/health` 的 `memAvailableMB` | `browser.js` 有空闲/低内存释放；仍不够就调大内存或减少并发（别把 MAX_PAGES 调大） |

## 15. 测试与验证

| 手段 | 覆盖 | 何时跑 |
|---|---|---|
| `node tools/test_links.mjs` | 链接识别（xsec_token、尾随标点、`&amp;`、零宽字符、公众号 `#wechat_redirect`、抖音 `modal_id`）+ 平台/id 判定 | 改 `lib/links.js`、前端 `detectLinks`、`xhsNoteId`/`douyinTarget` 后 |
| `BASE=… bash tools/smoke.sh` | 健康检查 → 三平台解析（期望 3 来源 88 张）→ 打 4 张包 → SSE → 下载 ZIP → `unzip -t` | 每次发布前；切换服务器前 |
| `node tools/probe_xhs.mjs <noteId>` | 同一笔记 5 种地址形式各自能否打开（打印最终 URL / `__INITIAL_STATE__` 命中 / 页面文字） | 小红书提取器失效时定位用 |
| 浏览器手工 | 粘贴 → 解析 → 勾选 → 设置 → 打包 → 下载；390×844 与 1280 各看一遍 | 改前端后 |
| `deploy/dev-probes/verify_ui.mjs` | 页面连通、favicon/og、移动端是否横向溢出、控制台报错 | 前端大改后（可选） |

## 16. 已知边界（写代码时别当成 bug）

- 抖音图是页面渲染版本（约 960×960 webp q75），不是原图——抖音不对外给原图直链。
- 小红书图是 webp；「统一 JPG」会再压一次（q92），「保留原格式」不重编码。
- 小红书/抖音偶尔风控（300011、验证码）属于平台侧，无法根除，只能重试或换时间。
- 境外 IP 访问小红书会被 302 到 `rednote.com` 域名，路径与字段一致。
- 解析/打包状态全在内存：**重启进程会清空解析缓存、issued 表与打包任务**（已签发的图片地址随之失效，用户需重新解析）。
- 单实例假设：不要起两个 Node 进程指向同一 `data/`（会抢端口/写同名临时文件）。

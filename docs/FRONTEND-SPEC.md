# pic.needai.ren 前端规格书（交付给前端实现）

## 目标
一个「粘贴链接 → 抓取文章图片 → 批量下载」的在线工具站。移动端优先，桌面端同样精致。
纯静态：`index.html + app.css + app.js`，不要构建步骤、不要外部 CDN、不要框架（可原生 JS）。
必须兼容 iOS Safari 15+ / Android Chrome / 桌面 Chrome。

项目根目录：`/www/wwwroot/pic.needai.ren`，静态文件放 `public/`。
本地后端已在运行：`http://127.0.0.1:3005`（同源 `/api/*`，部署后由 nginx 反代）。

## 后端接口（已实现，可直接调用）

### 1) 解析
`POST /api/parse`，`Content-Type: application/json`，body `{ "text": "粘贴的链接或整段分享文字" }`
成功：
```json
{
  "ok": true,
  "count": 42,
  "items": [{
    "platform": "xhs|douyin|wechat|generic",
    "platformName": "小红书|抖音|微信公众号|网页",
    "id": "xhs:683e...",
    "title": "夏天的yeah！",
    "author": "周也",
    "sourceUrl": "原文链接",
    "kind": "images|video|article",
    "notice": "可选的提示语（如“这条笔记是视频作品，只提供封面图”）",
    "images": [{"url":"原图地址","proxy":"/api/img?u=...&s=...","w":1706,"h":2560,"index":1}]
  }],
  "errors": [{"input":"粘贴的链接","platform":"xhs","platformName":"小红书","code":"XHS_LIMIT","message":"中文原因"}]
}
```
失败：`{ "ok": false, "message": "中文提示" }`（HTTP 400/429/500）

- 一次最多 6 条链接；小红书/抖音各需要 4–12 秒（真浏览器渲染），公众号/网页 1–3 秒。**加载态必须说明“正在打开页面提取图片，小红书/抖音可能需要 10 秒”**。
- `proxy` 是缩略图地址（webp/png，约 100KB），也可直接用于 <img>。
- 部分成功是常态：`items` 有内容同时 `errors` 非空，必须两块都展示。

### 2) 单张下载
`GET {proxy}&dl=1&name={文件名不含扩展名}&fmt=jpg|keep`
返回附件，服务端自动补正确扩展名（jpg/png/webp/gif）。
用于「单张下载」和「逐张下载」模式。

### 3) 打包 ZIP
`POST /api/zip`，body：
```json
{ "items":[{"url":"原图地址","name":"标题-01","platform":"xhs","seq":1}],
  "zipName":"夏天 的yeah", "fmt":"jpg" }
```
返回 `{ ok:true, jobId:"...", total:6, zipName:"....zip" }`

进度（SSE，`EventSource`）`GET /api/zip/{jobId}/events`，每条 `data: {...}`：
```json
{ "id":"...", "state":"running|done|error", "total":6, "done":3, "failed":1, "bytes":930568,
  "error":"", "items":[{"name":"标题-01","status":"pending|downloading|done|failed","error":"原因","ext":"jpg","size":898278}] }
```
完成后 `GET /api/zip/{jobId}/file` 返回 zip 附件（`state!=='done'` 时会 409）。

### 4) 健康检查 `GET /api/health`

## 交互与功能要求（逐条都要有）

1. **输入区**：大号 textarea，支持粘贴多条链接/整段分享文字；回车不提交（允许换行）；`Ctrl/⌘+Enter` 解析；粘贴后自动识别平台并显示小标签（小红书/抖音/公众号/网页）；按钮「解析图片」；解析中禁用并显示进度式加载文案（分阶段：识别链接 → 打开页面 → 提取图片）。
2. **结果区**：按来源分组卡片，每张卡片显示：平台徽标、标题（过长省略 + 点击可展开）、作者、图片张数、`notice` 提示条（如有）、`errors` 用红色提示条展示中文原因（不要 toast 一闪而过，错误必须留在页面上）。
3. **图片网格**：响应式，手机 3 列 / 平板 4 列 / 桌面 5–6 列，1:1 或 4:5 裁切缩略图，懒加载（`loading="lazy"`）。
   - 每张图右上角圆形勾选；点击图片打开大图预览（灯箱）：左右切换、显示「3/40」、可键盘 ←/→/Esc、可点背景关闭、移动端可左右滑动。
   - 未勾选时图片加轻微遮罩区分。
4. **选择能力**：单张勾选、图片组内「全选/取消」、「全部选中/清空」「反选」；顶部或底部实时显示「已选 N 张 / 共 M 张」。
5. **下载设置**（抽屉/底部弹层，移动端 bottom sheet，桌面端右侧抽屉）：
   - 命名方式：①「标题 + 编号」（默认，取来源文章标题）②「自定义名称 + 编号」（输入框，默认值“图片”，空时回退到标题）；可选 ③「只用编号」。**必须实时预览前 3 个文件名**（如 `夏天的yeah-01.jpg`）。
   - 编号位数：2 位（默认）/3 位；起始序号：1（默认，可改）。
   - 打包方式：打包成 ZIP（默认）/ 逐张下载。
   - 输出格式：统一 JPG（默认，webp 自动转）/ 保留原格式。
   - ZIP 文件名跟随当前命名前缀。
   - 设置持久化到 `localStorage`。
6. **下载执行**：
   - ZIP 模式：`POST /api/zip` → 打开 SSE 进度 → 显示进度面板：百分比进度条（平滑动画）、`已完成 3/6`、累计大小、失败数量；逐张状态（每行：文件名 + 状态图标 + 失败原因）；完成后出现「下载压缩包」大按钮并自动触发一次下载（移动端不要自动跳转，只显示按钮 + 文案提示）。
   - 逐张模式：按顺序 `fetch` 代理下载地址后触发 <a download>，页内显示同一套进度条；间隔 600ms，避免浏览器拦截；失败项记录原因。
   - 失败项：列出原因 + 「重试失败项」按钮（只重跑失败项，新 ZIP 或逐张）。
   - 全部失败/网络错误：面板内友好中文说明 + 重试。
7. **空状态/引导**：未解析时展示三平台使用说明（如何复制链接：App 内「分享 → 复制链接」，公众号「⋯ → 复制链接」），并给出「示例链接」按钮（点击填入真实可用链接：
   - 小红书 `https://www.rednote.com/discovery/item/683e8f9a000000002202fed1`
   - 抖音 `https://www.douyin.com/note/7668299666311970405`
   - 公众号 `https://mp.weixin.qq.com/s/4yHArSoqKwGnHozFTJEHjw`）
8. **全局**：所有文案中文；所有错误中文且写清原因；不出现英文报错原文。
9. **移动端**：无横向滚动；底部操作条用 `env(safe-area-inset-bottom)`；点击区域 ≥44px；输入框 `font-size:16px` 防止 iOS 聚焦缩放。
10. **性能**：缩略图必须懒加载；图片网格不要一次渲染上千节点（一次最多 150 张/组，超过分批“加载更多”）。

## 视觉规范
- 深色轻奢风：底色 `#0d1014`，卡片 `#151a21`，描边 `rgba(255,255,255,.07)`，圆角 16–20px，柔和阴影。
- 主色冰蓝 `#6ec3ff`，辅助玫瑰金 `#e6b49a`，渐变 `linear-gradient(135deg,#6ec3ff,#a78bfa)` 仅用于主按钮与进度条。
- 字体：`-apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`；正文 15–16px，标题 20–28px，行高 1.6。
- 毛玻璃：`backdrop-filter: blur(20px)` 用于顶栏与底部操作条（不支持的浏览器给纯色回退）。
- 动效克制：hover 0.2s、卡片进入 fade-up 60ms 阶梯、进度条 transition。
- 图标用内联 SVG（线性 1.5px），不要 emoji 当图标，不要外链图标库。

## 验收（必须实测后写进汇报）
1. `curl -s -X POST localhost:3005/api/parse -H 'Content-Type: application/json' -d '{"text":"<示例小红书链接>"}'` 有图；页面能渲染出来。
2. 桌面 1440×900、手机 390×844 各截一张图（`chromium --headless --screenshot` 或 playwright），保存到 `/tmp/pic-ui-desktop.png`、`/tmp/pic-ui-mobile.png`，确认无横向滚动、无遮挡、进度面板可读。
3. 控制台无 JS 报错（用 `--dump-dom` 或浏览器 console 检查）。
4. 报告：改了哪些文件、实测命令与结果、剩余问题。
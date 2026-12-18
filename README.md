# 拾图 · 文章图片批量下载

粘贴一条链接（或 App 里复制的整段分享文案），把文章里的图片全部抓下来，预览、勾选后按你自己的命名规则批量存到本地。

线上示例部署：<https://pic.needai.ren/>

支持平台：

| 平台 | 支持形态 | 取图方式 |
|---|---|---|
| 小红书 | 图文笔记、`xhslink` 短链、整段分享文案 | 读页面里的 `__INITIAL_STATE__` 取原图列表 |
| 抖音 | **图文**笔记 `/note/<id>` | 真实浏览器渲染后读图集，按资源名去重 |
| 微信公众号 | `mp.weixin.qq.com/s/...` | 直接取 HTML 正文区的 `img` |
| 任意网页 | 博客、新闻、商品详情页 | `<img>` / `og:image`，不足 2 张时用浏览器兜底 |

不支持：抖音/小红书**视频**作品（只给封面或直接提示不支持）、需要登录的私密内容。

![桌面端](docs/shots/report-desktop-hero.jpg)
![解析结果](docs/shots/report-desktop-results.jpg)

## 功能

- **粘贴即解析**：自动识别链接归属平台；一次最多 6 条；部分失败不影响其他链接，每条失败都给出中文原因。
- **先看再下**：缩略图网格 + 大图预览（左右翻页 / 键盘 ← → / 手机滑动），在预览里就能直接「勾选这张」。
- **挑着下**：单张勾选、整组全选、全部选中 / 清空 / 反选，底部实时显示「已选 N 张 / 共 M 张」。
- **命名规则**：标题 + 编号（默认）、自定义名称 + 编号、只用编号；编号 2 位或 3 位、可设起始序号；**前 3 个文件名实时预览**。
- **两种下载**：打包 ZIP（适合一次带走）/ 逐张保存；可选「统一转 JPG」或「保留原格式」。
- **真实进度**：百分比进度条、已完成张数、累计体积、失败张数、逐张状态与失败原因，失败项可单独重试。
- **移动端**：响应式、无横向滚动、safe-area 适配、输入框 16px 防缩放、点击区 ≥44px。

| 下载设置 | 打包完成 |
|---|---|
| ![设置](docs/shots/final-desktop-settings.jpg) | ![完成](docs/shots/final-desktop-done.jpg) |

## 技术架构

```
浏览器
  │  粘贴链接
  ▼
POST /api/parse ──► 平台分派 ──► 提取器（浏览器渲染 / HTML 解析）
  │                                  │
  │                                  ▼
  │                        过滤非公网地址 + HMAC 签名 + 登记已签发
  ▼
图片网格（缩略图走 /api/img 签名代理，不直连 CDN）
  │  勾选子集
  ▼
POST /api/zip ──► 打包任务（3 并发 worker）──► SSE 推进度 ──► GET /api/zip/{id}/file
```

- **前端**：原生 HTML/CSS/JS，无框架、无构建、无外部 CDN。
- **后端**：Node.js 22 + Express 4，单进程监听 `127.0.0.1:3005`，由 Nginx 反代。
- **渲染**：`puppeteer-core` + Chrome；**抖音必须 headful**（Xvfb 虚拟屏），headless 会拿到空壳页。
- **图片**：`sharp` 做 webp→JPG 转换；`archiver` v8 打 ZIP。

### 目录

```
server.js              接口入口（解析 / 图片代理 / 打包 / 进度）
lib/
  links.js             链接识别、平台判定、短链与 id 提取
  browser.js           浏览器单例、页并发、内存水位与空闲回收
  net.js               带超时的抓取、大小上限、图片类型嗅探
  download.js          单图下载 + 格式转换
  jobs.js              ZIP 任务、并发 worker、SSE 广播
  guard.js             只放行公网地址（防 SSRF / 开放代理）
  extractors/          小红书 / 抖音 / 公众号 / 通用网页 四个提取器
public/                前端三件套 + 图标
tools/smoke.sh         端到端冒烟脚本
tools/test_links.mjs   链接识别回归测试
tools/probe_xhs.mjs    小红书排查探针
deploy/                部署说明、systemd 单元、静态资源版本脚本、install.sh
docs/                  技术手册、修改须知、迁移手册、前端规格、截图
```

## 文档地图

| 文档 | 什么时候看 |
|---|---|
| [docs/TECH-MANUAL.md](docs/TECH-MANUAL.md) | **技术手册**：架构、每个文件的职责、解析/打包链路、接口契约、状态与缓存、并发、错误码、排障 |
| [docs/MAINTENANCE.md](docs/MAINTENANCE.md) | **修改须知**：改什么要同步改什么、踩过的坑、发布检查清单、反模式 |
| [docs/MIGRATION.md](docs/MIGRATION.md) | 换机器 / 迁到正式服务器（含一键 `deploy/install.sh`） |
| [deploy/README.md](deploy/README.md) | 本机运维速查：改前端/改后端后做什么、nginx 注意、故障对照 |
| [docs/FRONTEND-SPEC.md](docs/FRONTEND-SPEC.md) | 界面结构、移动端约定、交互规格 |
| [docs/PROJECT.md](docs/PROJECT.md) | 项目背景、实践过的操作路径、前端约定速记 |

## 接口

| 接口 | 说明 |
|---|---|
| `POST /api/parse` `{text}` | 一次最多 6 条链接，返回 `items[]`（标题/作者/图片，含签名代理地址）与 `errors[]`（中文原因） |
| `GET /api/img?u&s[&dl=1&name&fmt=jpg]` | 签名代理；`dl=1` 以附件下载，服务端按真实文件头补扩展名 |
| `POST /api/zip` `{items,zipName,fmt}` | 建打包任务，只接受本次解析签发过的地址 |
| `GET /api/zip/{id}/events` | SSE 进度（state / total / done / failed / bytes / 逐张状态） |
| `GET /api/zip/{id}/file` | 下载 ZIP（任务完成后才可下） |
| `GET /api/health` | 健康检查 |

## 运行

```bash
git clone https://github.com/dennis926/pic-downloader.git
cd pic-downloader
npm install

# 需要本机有 Chrome/Chromium；程序会按 lib/browser.js 里的候选路径查找
export PORT=3005

# 抖音必须 headful，否则页面反爬会返回空壳
xvfb-run -a -s "-screen 0 1280x900x24" node server.js
# 有桌面的机器可直接 node server.js
```

打开 <http://127.0.0.1:3005/>。

## 链接怎么粘（很重要）

- **链接里的 query 必须整条粘**：小红书网页版的 `?xsec_token=…&xsec_source=…` 是访问凭证，砍掉会打不开笔记。程序会完整保留 query，并自动清理粘在尾部的句号、括号、中文说明文字。
- 小红书候选地址按「原路径+原 query → 标准笔记路径+原 query → 重配 xsec_source → 裸链接」顺序尝试，`xsec_token` 与 `xsec_source` 保持成对，避免 token 与来源不匹配被拒。
- 用 App 的「分享 → 复制链接」（`xhslink.com/…` 短链）也可以，整段文字一起粘进来即可。
- 报错会说清原因：缺 token（`XHS_TOKEN`）、风控拦截/ token 过期（`XHS_LIMIT`，300031）、笔记已删除或仅自己可见（`XHS_EMPTY`）。

## 安全设计

- 图片代理必须带 HMAC 签名（密钥首次启动自动生成在 `.state/secret.key`），不是开放代理。
- 打包接口只接受解析阶段签发过的图片地址（3 小时有效），阻断任意 URL 访问。
- 只放行公网 `http(s)` 与 80/443 端口，拒绝内网、回环与非常规端口。
- 默认限流：解析 40 次/小时/IP、打包 30 次/小时/IP；单次 6 条链接；打包上限 300 张、单图 30MB。
- `.state/`、`data/` 已在 `.gitignore` 中排除，签名密钥与临时压缩包不会入库。

## 已知边界

- 抖音拿到的是页面渲染出的版本（约 960×960，q75 webp），不是原生大图；抖音不提供公开原图直链。
- 小红书原图是 webp，「统一转 JPG」时会有一次重编码。
- 依赖页面结构：平台改版可能导致提取器失效，届时需要更新 `lib/extractors/`。
- 短链（`v.douyin.com`、`xhslink.com`）逻辑已实现，但需要未过期的真实样本才能验证。

## 免责

仅用于下载自己发布的、或已获得授权的内容。请遵守各平台服务条款与著作权规定，不要去除他人作品的权利标识后传播。

## 部署说明

见 [deploy/README.md](deploy/README.md)：Nginx 反代（SSE 需关闭缓冲）、systemd 单元、证书、以及改前端后必须重算静态资源版本（`python3 deploy/hash_assets.py`）。

**换机器 / 迁到正式服务器**：见 [docs/MIGRATION.md](docs/MIGRATION.md)，新机上一键：

```bash
git clone https://github.com/dennis926/pic-downloader.git && cd pic-downloader
bash deploy/install.sh --check                      # 体检：依赖、内存、三平台连通性、端口占用
bash deploy/install.sh --dry-run                    # 预演：会用什么端口、写哪些文件，不改动
sudo DOMAIN=你的域名 bash deploy/install.sh          # 装依赖 + 建服务 + Nginx
BASE=http://127.0.0.1:3005 bash tools/smoke.sh      # 全链路冒烟，看到「全部通过」再切 DNS
```

### 安装脚本自带的兜底（不是靠人记）

| 机制 | 行为 |
|---|---|
| **端口占用自动避让** | 默认端口被占用时，自动在 +1…+50 区间找一个既能监听又能 bind 的空闲端口，并跳过 22/80/443/3306/6379 等系统端口；`PORT_STRICT=1` 可强制失败而不换 |
| **升级不换端口** | 检测到同目录已安装时进入升级模式，沿用原端口——避免「自己占着自己」被误判为冲突而换端口，导致 Nginx 反代 502 |
| **重复部署保护** | 同名服务但工作目录不同 → 拒绝（除非 `FORCE=1`）；域名已被别的站点占用 → 拒绝（除非 `FORCE=1`） |
| **改前备份** | 覆盖 systemd 单元 / Nginx 配置前，先备份到 `.state/install-backup/<时间戳>/` |
| **失败自动回滚** | 启动后 12 次健康检查不过 → 自动停服务并回滚；升级失败则恢复升级前的单元版本 |
| **Nginx 校验失败只撤站点** | `nginx -t` 不过时撤销本次写入并恢复旧配置，服务本身继续在 127.0.0.1 运行 |
| **一键卸载** | `sudo bash deploy/install.sh --rollback` 停止服务、删除单元、撤掉站点配置 |
| **并发锁** | 用 `flock` 防止两个人同时装 |
| **只监听本机** | 后端固定 `127.0.0.1`，公网只能经 Nginx；脚本还会检查单元里没有 `0.0.0.0` |
| **密钥权限** | `.state/` 设为 0700，`secret.key` 不入库 |

浏览器路径不再写死：按 `CHROME_PATH` 环境变量 → Playwright 自带内核 → 系统 chromium/chrome 的顺序查找。
`/api/health` 会回显 `chrome`、`display`、`memAvailableMB`、`host`，迁完先看它确认环境对不对。
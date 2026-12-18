# 迁移到正式服务器（运维手册）

结论：**可以迁，而且是一次复制就能走的那种。** 程序无数据库、无状态（除了签名密钥），代码已改造成不依赖当前服务器路径。

## 一、当前部署在哪

| 项 | 现值 |
|---|---|
| 代码目录 | `/www/wwwroot/pic.needai.ren` |
| 服务 | systemd `pic-needai.service`（`xvfb-run` 包着 node，监听 `127.0.0.1:3005`） |
| 反代 | 宝塔 Nginx 站点 `pic.needai.ren`（siteId 18） |
| 证书 | Let's Encrypt，`/www/server/panel/vhost/cert/pic.needai.ren/`，acme.sh 自动续期 |
| 运行时依赖 | Node ≥20（当前 22）、Chromium、xvfb、sharp 原生模块 |
| 仓库 | https://github.com/dennis926/pic-downloader |

## 二、新机器要求

| 项 | 要求 | 说明 |
|---|---|---|
| 系统 | Linux x86_64（Ubuntu 22.04+/Debian 12+ 或 RHEL 系） | 脚本用 apt/dnf 自动补依赖 |
| 内存 | **可用 ≥2GB**（建议 4GB） | Chromium 常驻约 300–500MB；低于 800MB 会起不来 |
| 磁盘 | ≥3GB | Chromium 约 400MB + 依赖约 80MB + 临时压缩包 |
| 端口 | 80/443 对外，3005 仅本机 | 后端不监听公网 |
| 出网 | **必须能访问** douyin.com、rednote.com、mp.weixin.qq.com | 装之前先用 `--check` 探一遍，访问不了就白装 |
| 身份 | root 或可 sudo | 要写 systemd 与 Nginx |

⚠️ 一个容易忽略的点：**不同机房的 IP 对平台的风控表现不一样**。机房 IP（尤其是被大量爬虫用过的段）被抖音拦的概率高于家宽。迁完必须在新机上跑一次真实解析，不能只看健康检查。

## 三、要带走什么

| 带走 | 说明 |
|---|---|
| 代码 | `git clone https://github.com/dennis926/pic-downloader.git`（推荐），或整目录 `rsync` |
| `.state/secret.key`（可选） | 图片代理的签名密钥。**不带也能跑**，首次启动自动生成新的；代价是旧链接里的图片签名立即失效，用户需重新解析一次 |
| 域名 DNS | 迁完把 A 记录指向新机 IP |

| 不用带 | 原因 |
|---|---|
| `node_modules/` | 含原生模块，必须在新机上 `npm install` 重装 |
| `data/` | 只有临时压缩包与缓存，2 小时自动清理 |
| Chromium 内核 | 新机自己装，脚本里 `CHROME_PATH` 会自动识别 |
| 证书文件 | 在新机重新签（DNS 切过去之后），或把 acme.sh 的目录整体拷过去 |

## 四、迁移步骤

### 1. 新机上先体检（不改任何东西）

```bash
git clone https://github.com/dennis926/pic-downloader.git /opt/pic-downloader
cd /opt/pic-downloader
bash deploy/install.sh --check
```

体检会逐项告诉你：Node 版本、有没有浏览器、有没有 xvfb、可用内存、磁盘，以及**三个平台能不能连通**。缺什么它会直接给出补齐命令。

### 2. 正式安装

```bash
sudo DOMAIN=pic.needai.ren bash deploy/install.sh
```

这一步做四件事：装 npm 依赖 → 建 `data/ .state/` → 写 systemd 单元并启动 → 本机 `/api/health` 自检。
域名先填着也行，Nginx 段会因为证书不存在而只给提示、不强行 reload（DNS 还没切时不影响旧机）。

### 3. 本机跑冒烟（在切 DNS 之前做）

```bash
cd /opt/pic-downloader
BASE=http://127.0.0.1:3005 bash tools/smoke.sh
```

期望输出：三平台 88 张、打包 4 张、`unzip` 无错、最后一行「全部通过」。**这一步不过就不要切 DNS。**

### 4. 签证书、切域名

```bash
# DNS 上把 pic.needai.ren 的 A 记录指向新机 IP，等生效
curl -s https://api.ipify.org                  # 确认新机出口 IP
# 申请证书（脚本写的 Nginx 配置默认用 /etc/letsencrypt/live/<域名>/ 路径）
certbot certonly --webroot -w /opt/pic-downloader/public -d pic.needai.ren
nginx -t && nginx -s reload
```

证书不在默认路径（例如宝塔面板签的证书）时，用这两个变量指定即可，脚本会把它们写进站点配置：

```bash
sudo DOMAIN=pic.needai.ren \
  SSL_CERT=/www/server/panel/vhost/cert/pic.needai.ren/fullchain.pem \
  SSL_KEY=/www/server/panel/vhost/cert/pic.needai.ren/privkey.pem \
  bash deploy/install.sh
```

### 5. 线上验收

```bash
curl -s https://pic.needai.ren/api/health     # 应看到 host/port/chrome/display/memAvailableMB
BASE=https://pic.needai.ren bash tools/smoke.sh
```

浏览器打开线上站点，完整走一遍：粘贴链接 → 解析 → 勾选 → 打包 → 下载。手机上也点一次。

## 五、切换与回滚

- **灰度建议**：先只切 DNS，旧机服务保持在线 24 小时。发现不对就把 A 记录改回去，旧机仍可用（数据无状态，不存在回滚丢数据的问题）。
- **确认稳定后**再在旧机上 `systemctl disable --now pic-needai` 并删除站点。
- 回滚成本极低：DNS 改回 + 旧机服务还在跑即可。

## 六、迁移后最容易踩的 4 个坑

| 现象 | 原因 | 处理 |
|---|---|---|
| `/api/health` 里 `chrome: 未找到…` | 新机没装浏览器，或 `CHROME_PATH` 指错 | `apt install chromium` 或在 systemd 里设 `CHROME_PATH` |
| 抖音一直报「页面没有加载出图片」 | 没有 Xvfb（headless 会被反爬拦成空壳），或内存不足 | 确认单元用 `xvfb-run` 启动；`/api/health` 看 `memAvailableMB` |
| 小红书报「缺少 xsec_token」 | 用户只贴了链接前半段 | 用 App「分享 → 复制链接」整段粘贴 |
| `sharp` 装不上 / 启动报原生模块错误 | 架构不符（如 ARM）或 Node 版本过低 | `npm rebuild sharp`；Node 升到 20+ |
| 装完 `502 Bad Gateway` | Nginx 反代的端口和实际监听端口不一致 | `ss -lntp \| grep 300` 看实际端口，再改 `proxy_pass`；脚本升级时会保持端口不变正是为了避免这个 |
| 端口被占用想固定用某个 | 默认会自动避让 | `PORT_STRICT=1` 直接失败；或先释放占用端口再装 |

## 七、一句话版本

```bash
git clone https://github.com/dennis926/pic-downloader.git && cd pic-downloader \
  && bash deploy/install.sh --check \
  && sudo DOMAIN=你的域名 bash deploy/install.sh \
  && BASE=http://127.0.0.1:3005 bash tools/smoke.sh
```

三行之内能在新机器上跑起来，最后一行「全部通过」才算装好。

## 八、部署脚本的安全机制（清单）

```bash
bash deploy/install.sh --check     # 体检（含端口占用），不改
bash deploy/install.sh --dry-run   # 预演：选哪个端口、写哪些文件
sudo bash deploy/install.sh        # 安装
sudo bash deploy/install.sh --rollback   # 卸载：停服务 + 删单元 + 撤站点
```

- **端口**：占用则自动在 +1…+50 找一个既没人监听、又能真正 bind 的端口，跳过 22/80/443/3306/6379 等系统端口；`PORT_STRICT=1` 改为直接失败。
- **升级**：同目录已装 → 不换端口（否则 Nginx 反代必 502），沿用原 `PUBLIC_HOST` 与日志路径；显式传新 `PORT` 才会改，并提示同步改 `proxy_pass`。
- **防重复部署**：同名服务但目录不同 → 拒绝；域名已被其它站点用 → 拒绝；**同目录已由别的服务名安装时明确提示**（并给出正确的 `SERVICE=` 命令）；都要 `FORCE=1` 才强行覆盖。
- **改前备份**：单元与 Nginx 配置备份到 `.state/install-backup/<时间戳>/`。
- **失败回滚**：健康检查 12 次不过 → 停服务；首次安装删单元，升级失败恢复升级前的单元版本。
- **Nginx**：`nginx -t` 不过 → 撤销本次站点配置并恢复备份，服务本身继续跑。
- **并发锁**：`flock /tmp/pic-downloader-install.lock`，防两人同装。
- **暴露面**：后端只 `127.0.0.1`；脚本检查单元里没有 `0.0.0.0`；`.state/` 0700。
- 安装记录写在 `.state/install.state.<服务名>`（0600），`--rollback` 依赖它。

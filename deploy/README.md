# 部署与运维（pic.needai.ren）

> 换机器 / 迁到正式服务器：看 [../docs/MIGRATION.md](../docs/MIGRATION.md)，一键脚本是 [install.sh](install.sh)。

## 零、新机器一键安装
```bash
bash deploy/install.sh --check        # 只体检：Node、浏览器、xvfb、内存、三平台连通性
sudo DOMAIN=你的域名 bash deploy/install.sh
```
脚本会自动：装 npm 依赖 → 建 data/.state → 写 systemd 单元（含 CHROME_PATH/PUBLIC_HOST）→ 启动 → 本机健康检查。
浏览器路径不再写死，识别顺序是 `CHROME_PATH` 环境变量 → Playwright 自带内核 → 系统 chromium/chrome。

## 一、组成
| 部分 | 位置 |
|---|---|
| 代码 | `/www/wwwroot/pic.needai.ren` |
| 前端静态 | `public/`（`index.html`、`app.css`、`app.js`） |
| 后端 | `server.js` + `lib/`，监听 `127.0.0.1:3005` |
| 守护进程 | systemd `pic-needai.service`（已 enable，开机自启） |
| Nginx | 宝塔站点 id=18，配置 `/www/server/panel/vhost/nginx/pic.needai.ren.conf` |
| 证书 | Let's Encrypt ECC，`/www/server/panel/vhost/cert/pic.needai.ren/`，acme.sh 每日 cron 续期 |
| 应用日志 | `/www/wwwlogs/pic-needai-app.log` |
| 访问/错误日志 | `/www/wwwlogs/pic.needai.ren.log` `.error.log` |

## 二、改前端后必须做的一步
```bash
cd /www/wwwroot/pic.needai.ren
python3 deploy/hash_assets.py      # 重算 ?v= 内容哈希，否则浏览器会继续跑旧 JS
```
Nginx 里 `index.html` 是 `no-cache`，`app.js/app.css` 是 7 天长缓存 —— 靠 `?v=` 破缓存。

## 三、改后端后
```bash
systemctl restart pic-needai
sleep 5 && curl -s https://pic.needai.ren/api/health
tail -20 /www/wwwlogs/pic-needai-app.log
```

## 四、验收
```bash
bash tools/smoke.sh
```
会依次检查：健康检查 → 三平台解析（期望 3 来源 88 张）→ 打包下载 → 解压校验。

## 五、Nginx 注意
本机 nginx 由 **init.d** 管理（`systemctl reload nginx` 会报 unit 非 active）：
```bash
nginx -t && /etc/init.d/nginx reload
```

## 六、依赖与浏览器
- Node v22（`/usr/bin/node`）
- npm 依赖：`express@4`、`archiver@8`（ESM，用 `ZipArchive` 具名导入）、`puppeteer-core@26`、`sharp`
- Chromium：`/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`（Playwright 自带；`lib/browser.js` 里有候选路径列表）
- **抖音必须 headful**：systemd 单元用 `xvfb-run` 起虚拟屏，headless shell 下抖音返回空壳页

## 七、故障对照
| 现象 | 原因 / 处理 |
|---|---|
| 页面一直显示旧样式 | 忘了跑 `deploy/hash_assets.py` |
| 解析小红书/抖音报“暂时限制了访问” | 平台风控，重试或换网络；确认 `ps aux \| grep chrome` 有进程 |
| 打包一直 0% | 看应用日志是否有 `EADDRINUSE` 或 Chromium 启动失败 |
| 压缩包 404 | 超过 2 小时被清理，重新打包 |
| 抖音报“只提取图文作品” | 链接是 `/video/`，本工具不下视频 |
| `502` | 后端没起来：`systemctl status pic-needai` |

## 八、回滚
见 `CHANGES/C-20261215-01` 的 rollback 段（台账在 `/root/.hermes/memories/projects/pic-downloader/CHANGES/`）。
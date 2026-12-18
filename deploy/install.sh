#!/usr/bin/env bash
# 拾图（pic-downloader）一键安装 / 迁移脚本
#
#   bash deploy/install.sh --check                              # 只体检，不改任何东西
#   sudo bash deploy/install.sh                                 # 装依赖 + 建 systemd 服务
#   sudo DOMAIN=pic.example.com bash deploy/install.sh          # 再加 Nginx 站点
#   sudo DOMAIN=pic.example.com ACME=1 bash deploy/install.sh   # 再申请证书
#
# 支持 Debian/Ubuntu（apt）与 RHEL 系（dnf/yum）。其它发行版用 --check 看缺什么。
set -uo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
PORT="${PORT:-3005}"
DOMAIN="${DOMAIN:-}"
ACME="${ACME:-0}"
SERVICE="${SERVICE:-pic-downloader}"
CHECK_ONLY=0
[[ "${1:-}" == "--check" ]] && CHECK_ONLY=1

ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
bad()  { printf '  \033[31m✗\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }
has()  { command -v "$1" >/dev/null 2>&1; }

MISSING=0
need() { bad "缺少 $1 —— $2"; MISSING=$((MISSING + 1)); }

detect_pm() {
  if has apt-get; then echo apt
  elif has dnf; then echo dnf
  elif has yum; then echo yum
  else echo none; fi
}

find_chrome() {
  if [[ -n "${CHROME_PATH:-}" && -x "${CHROME_PATH}" ]]; then echo "$CHROME_PATH"; return; fi
  local c
  for c in $(ls -1d /root/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2>/dev/null | sort -r) \
           /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome \
           /usr/bin/google-chrome-stable /snap/bin/chromium /opt/google/chrome/chrome; do
    [[ -x "$c" ]] && { echo "$c"; return; }
  done
  echo ""
}

step "1. 环境体检"
echo "  目录：$APP_DIR"
echo "  端口：$PORT"
echo "  域名：${DOMAIN:-（未指定，跳过 Nginx / 证书）}"

[[ -f "$APP_DIR/server.js" ]] && ok "代码目录正确（server.js 存在）" || need "server.js" "请在仓库根目录运行本脚本"

if has node; then
  NV=$(node -v); MAJ=$(echo "$NV" | sed 's/^v//' | cut -d. -f1)
  if (( MAJ >= 20 )); then ok "Node $NV"; else need "Node 不低于 20" "当前 $NV"; fi
else need "Node.js" "建议 22（NodeSource 或 nvm）"; fi

CHROME=$(find_chrome)
if [[ -n "$CHROME" ]]; then ok "浏览器 $CHROME"; else need "Chromium/Chrome" "apt install chromium，或 npx playwright install chromium"; fi

has xvfb-run && ok "xvfb-run（抖音需要 headful）" || need "xvfb" "apt install xvfb"
has curl && ok "curl" || need "curl" "装一个"
has unzip && ok "unzip" || warn "没有 unzip（只影响手工校验压缩包）"
has python3 && ok "python3（静态资源版本脚本用到）" || warn "没有 python3，deploy/hash_assets.py 用不了"
has nginx && ok "nginx" || warn "没有 nginx（需要自己准备反代与 SSL）"

MEM_MB=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)
if (( MEM_MB >= 1500 )); then ok "可用内存 ${MEM_MB}MB"
elif (( MEM_MB >= 800 )); then warn "可用内存 ${MEM_MB}MB，偏紧（建议 2GB 以上）"
else bad "可用内存 ${MEM_MB}MB —— 太低，Chromium 起不来"; MISSING=$((MISSING + 1)); fi

DISK_GB=$(df -BG --output=avail "$APP_DIR" 2>/dev/null | tail -1 | tr -dc '0-9')
DISK_GB=${DISK_GB:-0}
if (( DISK_GB >= 3 )); then ok "磁盘可用 ${DISK_GB}G"; else warn "磁盘可用 ${DISK_GB}G，偏小（Chromium 约 400MB）"; fi

step "2. 出网连通性（三个平台都必须能访问）"
for u in https://www.douyin.com https://www.rednote.com https://mp.weixin.qq.com; do
  code=$(curl -s -o /dev/null -m 12 -w '%{http_code}' -A 'Mozilla/5.0' "$u" 2>/dev/null || echo 000)
  case "$code" in
    2*|3*|4*) ok "$u → HTTP $code" ;;
    *) bad "$u 不可达（$code）—— 这台机器可能访问不了该平台" ;;
  esac
done

if (( MISSING > 0 )); then
  step "体检结论：缺 $MISSING 项，先补齐再装"
  echo "  Debian/Ubuntu 补齐：apt-get update && apt-get install -y chromium xvfb curl unzip python3 nginx"
  echo "  Node 低于 20 用 NodeSource 装 22；Chromium 装不到就用 npx playwright install chromium"
  exit 1
fi
ok "体检通过"

if (( CHECK_ONLY == 1 )); then
  step "只体检模式：没有改动任何东西"
  echo "  正式安装： sudo DOMAIN=你的域名 bash deploy/install.sh"
  exit 0
fi

step "3. 安装运行时依赖"
cd "$APP_DIR" || exit 1
if [[ ! -f node_modules/express/package.json ]]; then
  echo "  npm 安装依赖（约 78MB，含 sharp 原生模块）..."
  npm install --omit=dev --no-audit --no-fund 2>&1 | tail -3
else
  ok "node_modules 已存在，跳过"
fi

mkdir -p data/cache data/zips .state public
chmod 700 .state 2>/dev/null || true

step "4. 配置 systemd 服务（$SERVICE）"
UNIT="/etc/systemd/system/${SERVICE}.service"
CHROME_LINE=""
[[ -n "$CHROME" ]] && CHROME_LINE="Environment=CHROME_PATH=$CHROME"
NODE_BIN=$(command -v node)

cat > "$UNIT" <<UNIT_EOF
[Unit]
Description=拾图 · 文章图片批量下载（pic-downloader）
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=NODE_OPTIONS=--max-old-space-size=768
Environment=PUBLIC_HOST=${DOMAIN:-localhost}
Environment=PORT=$PORT
$CHROME_LINE
ExecStart=/usr/bin/xvfb-run -a -s "-screen 0 1280x900x24" $NODE_BIN $APP_DIR/server.js
Restart=always
RestartSec=3
KillMode=mixed
TimeoutStopSec=15
LimitNOFILE=65535
StandardOutput=append:/var/log/${SERVICE}.log
StandardError=append:/var/log/${SERVICE}.log

[Install]
WantedBy=multi-user.target
UNIT_EOF

ok "写入 $UNIT"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1
systemctl restart "$SERVICE"
sleep 6
if systemctl is-active --quiet "$SERVICE"; then ok "服务已启动"; else bad "服务没起来，看 /var/log/${SERVICE}.log"; fi

step "5. 本机自检"
H=$(curl -s -m 10 "http://127.0.0.1:$PORT/api/health")
if [[ "$H" == *'"ok":true'* ]]; then
  ok "健康检查通过"
  echo "  $H"
else
  bad "健康检查失败：$H"
fi

if [[ -n "$DOMAIN" ]] && has nginx; then
  step "6. 配置 Nginx 站点（$DOMAIN）"
  NGX_DIR=/etc/nginx/conf.d
  [[ -d /www/server/panel/vhost/nginx ]] && NGX_DIR=/www/server/panel/vhost/nginx
  mkdir -p "$NGX_DIR"
  cat > "$NGX_DIR/${SERVICE}.conf" <<NGX_EOF
server {
    listen 80;
    server_name $DOMAIN;
    location ^~ /.well-known/acme-challenge/ { root $APP_DIR/public; allow all; }
    location / { return 301 https://\$host\$request_uri; }
}

server {
    listen 443 ssl;
    http2 on;
    server_name $DOMAIN;
    root $APP_DIR/public;
    index index.html;

    ssl_certificate     /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;

    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;

    location /api/ {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }

    location ~* \.(?:css|js|svg|woff2?|png|jpe?g|webp|gif|ico)$ {
        expires 7d;
        add_header Cache-Control "public";
        try_files \$uri =404;
    }

    location = /index.html { add_header Cache-Control "no-cache, must-revalidate"; }
    location ~ /\.(?!well-known) { return 404; }
    location / { try_files \$uri \$uri/ /index.html; }
}
NGX_EOF
  ok "写入 $NGX_DIR/${SERVICE}.conf（证书路径假定 certbot 默认位置）"

  if nginx -t >/dev/null 2>&1; then
    nginx -s reload 2>/dev/null || systemctl reload nginx 2>/dev/null || true
    ok "Nginx 配置校验通过并已重载"
  else
    warn "Nginx 校验未通过（多半是证书还没生成）。先跑："
    echo "    certbot certonly --webroot -w $APP_DIR/public -d $DOMAIN"
    echo "  再执行： nginx -t && nginx -s reload"
  fi
fi

step "完成"
echo "  服务名    ：$SERVICE"
echo "  应用日志  ：/var/log/${SERVICE}.log"
echo "  本机访问  ：http://127.0.0.1:$PORT/"
[[ -n "$DOMAIN" ]] && echo "  对外地址  ：https://$DOMAIN/"
echo "  冒烟测试  ：BASE=http://127.0.0.1:$PORT bash tools/smoke.sh"
echo "  备份密钥  ：.state/secret.key（可选带走；不带会自动重新生成，已发出的图片链接会失效）"

#!/usr/bin/env bash
# 拾图（pic-downloader）安装 / 迁移脚本（带安全兜底）
#
#   bash deploy/install.sh --check       只体检（含端口检查），不改任何东西
#   bash deploy/install.sh --dry-run     预演：体检 + 选端口 + 打印将做什么
#   sudo bash deploy/install.sh          安装；端口被占用会自动换空闲的
#   sudo DOMAIN=pic.example.com bash deploy/install.sh
#   sudo bash deploy/install.sh --rollback   按上次记录干净拆除
#
# 变量：PORT=3005 DOMAIN= SERVICE=pic-downloader FORCE=1 PORT_STRICT=1 CHROME_PATH= SSL_CERT= SSL_KEY=
set -uo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
PORT="${PORT:-3005}"
DOMAIN="${DOMAIN:-}"
ACME="${ACME:-0}"
SERVICE="${SERVICE:-pic-downloader}"
FORCE="${FORCE:-0}"
PORT_STRICT="${PORT_STRICT:-0}"

MODE=install
case "${1:-}" in
  --check)    MODE=check ;;
  --dry-run)  MODE=dry ;;
  --rollback) MODE=rollback ;;
  --help|-h)  sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
esac

ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
bad()  { printf '  \033[31m✗\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
step() { printf '\n\033[1m%s\033[0m\n' "$*"; }
has()  { command -v "$1" >/dev/null 2>&1; }

STATE_DIR="$APP_DIR/.state"
STATE_FILE="$STATE_DIR/install.state.${SERVICE}"
UNIT="/etc/systemd/system/${SERVICE}.service"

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

# ------------------------------------------------------------ 端口占用处理
RESERVED=" 20 21 22 23 25 53 110 143 465 587 631 993 995 3306 5432 6379 8080 8443 9000 9090 27017 22703 "

port_owner() {
  local who
  who=$(ss -lntp 2>/dev/null | grep -E "[:.]$1[[:space:]]" | head -1 | sed -nE 's/.*users:\(\("([^"]+)".*/\1/p')
  echo "${who:-未知进程}"
}

# 既没有人监听，也要真的能 bind 成功
port_free() {
  local p="$1"
  if ss -lntH 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${p}$"; then return 1; fi
  if has python3; then
    python3 -c '
import socket, sys
p = int(sys.argv[1])
for h in ("127.0.0.1", "0.0.0.0"):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        s.bind((h, p))
    except OSError:
        sys.exit(1)
    finally:
        s.close()
' "$p" >/dev/null 2>&1
    return $?
  fi
  return 0
}

CHOSEN_PORT=""
pick_port() {
  local want="$1" p
  if port_free "$want"; then CHOSEN_PORT="$want"; return 0; fi
  local owner; owner=$(port_owner "$want")
  if [[ "$PORT_STRICT" == "1" ]]; then
    bad "端口 $want 已被占用（$owner）；PORT_STRICT=1 要求直接失败"
    return 1
  fi
  warn "端口 $want 已被占用（$owner），自动改用一个空闲端口"
  for p in $(seq $((want + 1)) $((want + 50))); do
    case "$RESERVED" in *" $p "*) continue ;; esac
    if port_free "$p"; then CHOSEN_PORT="$p"; return 0; fi
  done
  bad "从 $want 到 $((want + 50)) 都没有空闲端口，请用 PORT=xxxx 指定"
  return 1
}

# ------------------------------------------------------------ 状态与回滚
NGINX_CONF=""; BACKUP_UNIT=""; BACKUP_NGINX=""; NGINX_CREATED=0

nginx_conf_path() {
  if [[ -d /www/server/panel/vhost/nginx ]]; then
    echo "/www/server/panel/vhost/nginx/${SERVICE}.conf"
  elif [[ -d /etc/nginx/conf.d ]]; then
    echo "/etc/nginx/conf.d/${SERVICE}.conf"
  else
    echo ""
  fi
}

nginx_reload() {
  nginx -s reload 2>/dev/null || systemctl reload nginx 2>/dev/null || true
}

write_state() {
  mkdir -p "$STATE_DIR"
  {
    echo "SERVICE=$SERVICE"
    echo "APP_DIR=$APP_DIR"
    echo "CHOSEN_PORT=${CHOSEN_PORT:-}"
    echo "DOMAIN=$DOMAIN"
    echo "NGINX_CONF=${NGINX_CONF:-}"
    echo "BACKUP_UNIT=${BACKUP_UNIT:-}"
    echo "BACKUP_NGINX=${BACKUP_NGINX:-}"
    echo "NGINX_CREATED=${NGINX_CREATED:-0}"
    echo "UPGRADE=${UPGRADE:-0}"
    echo "INSTALLED_AT=$(date -Iseconds)"
  } > "$STATE_FILE"
  chmod 600 "$STATE_FILE"
}

rollback_install() {
  local action="${1:-remove}"   # remove = 卸载；restore = 安装失败时恢复升级前的版本
  step "回滚（$action）"
  local keep_state="${KEEP_STATE:-0}"
  [[ -f "$STATE_FILE" ]] && . "$STATE_FILE"
  if [[ -f "$UNIT" ]]; then
    systemctl disable --now "$SERVICE" >/dev/null 2>&1 && ok "停止并禁用 $SERVICE"
    if [[ "$action" == "restore" && -n "$BACKUP_UNIT" && -f "$BACKUP_UNIT" ]]; then
      cp -f "$BACKUP_UNIT" "$UNIT"; ok "已恢复升级前的单元：$BACKUP_UNIT"
    else
      rm -f "$UNIT"; ok "删除 unit：$UNIT"
      [[ -n "$BACKUP_UNIT" && -f "$BACKUP_UNIT" ]] && ok "上一版单元保留在 $BACKUP_UNIT（恢复：cp 回 $UNIT）"
    fi
    systemctl daemon-reload 2>/dev/null
  fi
  if [[ -n "$NGINX_CONF" ]]; then
    if [[ -n "$BACKUP_NGINX" && -f "$BACKUP_NGINX" && "$NGINX_CREATED" != "1" ]]; then
      cp -f "$BACKUP_NGINX" "$NGINX_CONF"; ok "恢复原 Nginx 配置"
    elif [[ -f "$NGINX_CONF" ]]; then
      rm -f "$NGINX_CONF"; ok "删除新建 Nginx 配置：$NGINX_CONF"
      [[ -n "$BACKUP_NGINX" && -f "$BACKUP_NGINX" ]] && ok "旧 Nginx 配置备份：$BACKUP_NGINX"
    fi
    if has nginx && nginx -t >/dev/null 2>&1; then nginx_reload; ok "Nginx 已重载"; fi
  fi
  [[ "$keep_state" == "1" ]] || rm -f "$STATE_FILE"
  ok "回滚完成（代码、node_modules 未动）"
}
# ------------------------------------------------------------ 回滚模式
if [[ "$MODE" == "rollback" ]]; then
  if [[ ! -f "$STATE_FILE" ]]; then
    bad "没有安装记录 $STATE_FILE，无法按记录回滚"
    echo "  手工拆除：systemctl disable --now $SERVICE && rm -f $UNIT && systemctl daemon-reload"
    exit 1
  fi
  rollback_install
  exit 0
fi

# ------------------------------------------------------------ 并发锁
LOCK=/tmp/pic-downloader-install.lock
if has flock; then
  exec 9>"$LOCK"
  if ! flock -n 9; then bad "另一个安装进程正在运行（$LOCK）"; exit 1; fi
fi

step "1. 环境体检"
echo "  目录：$APP_DIR"
echo "  端口：$PORT（被占用会自动换）"
echo "  域名：${DOMAIN:-（未指定，跳过 Nginx）}"

[[ -f "$APP_DIR/server.js" ]] && ok "代码目录正确" || need "server.js" "请在仓库根目录运行"

if has node; then
  NV=$(node -v); MAJ=$(echo "$NV" | sed "s/^v//" | cut -d. -f1)
  if (( MAJ >= 20 )); then ok "Node $NV"; else need "Node 不低于 20" "当前 $NV"; fi
else need "Node.js" "建议 22"; fi

CHROME=$(find_chrome)
if [[ -n "$CHROME" ]]; then ok "浏览器 $CHROME"; else need "Chromium/Chrome" "apt install chromium 或 npx playwright install chromium"; fi

has xvfb-run && ok "xvfb-run（抖音需要 headful）" || need "xvfb" "apt install xvfb"
has curl && ok "curl" || need "curl" "装一个"
has unzip && ok "unzip" || warn "没有 unzip（只影响手工校验压缩包）"
has python3 && ok "python3" || warn "没有 python3：端口探测与静态资源脚本会退化"
has nginx && ok "nginx" || warn "没有 nginx（需自备反代）"

MEM_MB=$(awk "/MemAvailable/{print int(\$2/1024)}" /proc/meminfo 2>/dev/null || echo 0)
if (( MEM_MB >= 1500 )); then ok "可用内存 ${MEM_MB}MB"
elif (( MEM_MB >= 800 )); then warn "可用内存 ${MEM_MB}MB，偏紧"
else bad "可用内存 ${MEM_MB}MB —— 太低，Chromium 起不来"; MISSING=$((MISSING+1)); fi

DISK_GB=$(df -BG --output=avail "$APP_DIR" 2>/dev/null | tail -1 | tr -dc "0-9"); DISK_GB=${DISK_GB:-0}
if (( DISK_GB >= 3 )); then ok "磁盘可用 ${DISK_GB}G"; else warn "磁盘可用 ${DISK_GB}G，偏小"; fi
step "2. 出网连通性（三个平台都必须能访问）"
for u in https://www.douyin.com https://www.rednote.com https://mp.weixin.qq.com; do
  code=$(curl -s -o /dev/null -m 12 -w "%{http_code}" -A "Mozilla/5.0" "$u" 2>/dev/null || echo 000)
  case "$code" in
    2*|3*|4*) ok "$u → HTTP $code" ;;
    *) bad "$u 不可达（$code）—— 这台机器访问不了该平台" ;;
  esac
done

if (( MISSING > 0 )); then
  step "体检结论：缺 $MISSING 项"
  echo "  Debian/Ubuntu：apt-get update && apt-get install -y chromium xvfb curl unzip python3 nginx"
  echo "  Node 低于 20 用 NodeSource 装 22；Chromium 装不到就用 npx playwright install chromium"
  exit 1
fi
ok "体检通过"

step "3. 重复部署与冲突检查"
UPGRADE=0
OLD_PORT=""; OLD_HOST=""; OLD_LOG=""
if [[ -f "$UNIT" ]]; then
  OLD_WD=$(systemctl show -p WorkingDirectory --value "$SERVICE" 2>/dev/null)
  if [[ -n "$OLD_WD" && "$OLD_WD" != "$APP_DIR" && "$FORCE" != "1" ]]; then
    bad "已存在同名服务 $SERVICE，工作目录是 $OLD_WD（不是 $APP_DIR）"
    echo "  换个服务名：SERVICE=别的名字 重新运行；确认要覆盖就加 FORCE=1"
    exit 2
  fi
  if [[ -n "$OLD_WD" && "$OLD_WD" == "$APP_DIR" ]]; then
    UPGRADE=1
    OLD_PORT=$(sed -n 's/^Environment=PORT=//p' "$UNIT" | head -1)
    OLD_HOST=$(sed -n 's/^Environment=PUBLIC_HOST=//p' "$UNIT" | head -1)
    OLD_LOG=$(sed -n 's/^StandardOutput=append://p' "$UNIT" | head -1)
    warn "本目录已装过（$SERVICE），按「升级」处理：沿用原端口 ${OLD_PORT:-?} 与域名 ${OLD_HOST:-?}，不自动换端口"
  fi
fi

step "4. 端口分配"
OTHER_SVC=""; OTHER_PORT=""
for f in /etc/systemd/system/*.service; do
  [[ -f "$f" ]] || continue
  [[ "$f" == "$UNIT" ]] && continue
  if grep -qx "WorkingDirectory=$APP_DIR" "$f" 2>/dev/null; then
    OTHER_SVC=$(basename "$f" .service)
    OTHER_PORT=$(sed -n 's/^Environment=PORT=//p' "$f" | head -1)
    break
  fi
done
if [[ -n "$OTHER_SVC" ]]; then
  warn "本目录已由服务 $OTHER_SVC 安装（端口 ${OTHER_PORT:-?}），当前服务名是 $SERVICE"
  warn "如果只想升级它：SERVICE=$OTHER_SVC bash deploy/install.sh"
  warn "继续会再起一个实例、占用另一个端口（同一目录双实例不推荐）"
fi

if (( UPGRADE == 1 )) && [[ -n "$OLD_PORT" ]]; then
  # 升级场景：端口正被「自己」占用是正常的，默认沿用，绝不因"被占用"而自动换（否则 Nginx 反代 502）
  if [[ "$PORT" != "$OLD_PORT" ]] && port_free "$PORT"; then
    CHOSEN_PORT="$PORT"
    warn "端口由 $OLD_PORT 改为 $CHOSEN_PORT：请同步修改 Nginx 里的 proxy_pass"
  else
    CHOSEN_PORT="$OLD_PORT"
    [[ "$PORT" != "$OLD_PORT" ]] && warn "想改到 $PORT，但它被占用或不空闲，仍用原端口 $OLD_PORT"
    ok "沿用原端口 $CHOSEN_PORT（升级模式不自动换端口）"
  fi
else
  if ! pick_port "$PORT"; then exit 1; fi
  if [[ "$CHOSEN_PORT" == "$PORT" ]]; then
    ok "端口 $PORT 空闲，使用它"
  else
    ok "改用空闲端口 $CHOSEN_PORT（原 $PORT 被占用，可能来自其它服务/上次未卸干净）"
  fi
fi

if [[ -n "$DOMAIN" ]]; then
  NGINX_CONF=$(nginx_conf_path)
  if [[ -z "$NGINX_CONF" ]]; then
    warn "找不到 Nginx 配置目录，跳过站点配置（只装服务）"; DOMAIN=""; NGINX_CONF=""
  else
    for f in /etc/nginx/conf.d/*.conf /www/server/panel/vhost/nginx/*.conf; do
      [[ -f "$f" ]] || continue
      [[ "$f" == "$NGINX_CONF" ]] && continue
      if grep -qE "server_name[^;]*${DOMAIN//./\\.}([[:space:];]|$)" "$f" 2>/dev/null; then
        if [[ "$FORCE" != "1" ]]; then
          bad "域名 $DOMAIN 已出现在 $f 里（另一个站点在用）"
          echo "  加 FORCE=1 强制覆盖，或换一个域名"
          exit 3
        fi
        warn "域名 $DOMAIN 已存在于 $f，FORCE=1 继续"
      fi
    done
  fi
fi
ok "重复部署检查通过"
if [[ "$MODE" == "check" ]]; then
  step "只体检模式：没有改动任何东西"
  echo "  安装： sudo DOMAIN=你的域名 bash deploy/install.sh"
  echo "  预演： bash deploy/install.sh --dry-run"
  exit 0
fi

if [[ "$MODE" == "dry" ]]; then
  step "预演（没有改动任何东西）"
  echo "  将安装依赖到 $APP_DIR/node_modules"
  echo "  将写 systemd 单元 $UNIT（端口 $CHOSEN_PORT）"
  [[ -n "$DOMAIN" ]] && echo "  将写 Nginx 配置 $NGINX_CONF（反代到 127.0.0.1:$CHOSEN_PORT）"
  [[ -f "$UNIT" ]] && echo "  注意：$UNIT 已存在，正式安装时会先备份"
  exit 0
fi

step "5. 安装运行时依赖"
cd "$APP_DIR" || exit 1
if [[ ! -f node_modules/express/package.json ]]; then
  echo "  npm 安装依赖（约 78MB，含 sharp 原生模块）..."
  npm install --omit=dev --no-audit --no-fund 2>&1 | tail -3
else
  ok "node_modules 已存在，跳过"
fi

mkdir -p data/cache data/zips .state public
chmod 700 .state 2>/dev/null || true

OWNER=$(stat -c %U "$APP_DIR" 2>/dev/null)
PERM=$(stat -c %a "$APP_DIR" 2>/dev/null)
[[ "${PERM: -1}" == "7" || "${PERM: -1}" == "6" ]] && warn "目录 $APP_DIR 其它用户可写（权限 $PERM），建议 chmod 755"

step "6. 备份旧配置"
TS=$(date +%Y%m%d-%H%M%S)
BK="$STATE_DIR/install-backup/$TS"
mkdir -p "$BK"
if [[ -f "$UNIT" ]]; then cp -f "$UNIT" "$BK/service.bak"; BACKUP_UNIT="$BK/service.bak"; ok "已备份原 systemd 单元"; fi
if [[ -n "$NGINX_CONF" && -f "$NGINX_CONF" ]]; then cp -f "$NGINX_CONF" "$BK/nginx.conf.bak"; BACKUP_NGINX="$BK/nginx.conf.bak"; ok "已备份原 Nginx 配置"; fi
[[ -z "$BACKUP_UNIT" && -z "$BACKUP_NGINX" ]] && ok "没有旧配置需要备份"
write_state
step "7. 写 systemd 单元（端口 $CHOSEN_PORT）"
CHROME_LINE=""
[[ -n "$CHROME" ]] && CHROME_LINE="Environment=CHROME_PATH=$CHROME"
NODE_BIN=$(command -v node)

# 域名与日志：升级时沿用原单元里的值，避免把线上配置改回 localhost / 默认日志路径
UNIT_HOST="${DOMAIN:-}"
if [[ -z "$UNIT_HOST" && -n "$OLD_HOST" ]]; then UNIT_HOST="$OLD_HOST"; fi
if [[ -z "$UNIT_HOST" ]]; then UNIT_HOST="localhost"; fi
UNIT_LOG="$OLD_LOG"
if [[ -z "$UNIT_LOG" ]]; then UNIT_LOG="/var/log/${SERVICE}.log"; fi
[[ "$UNIT_HOST" != "localhost" ]] && ok "PUBLIC_HOST=$UNIT_HOST" || warn "PUBLIC_HOST=localhost（没配域名时正常）"
ok "日志：$UNIT_LOG"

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
Environment=PUBLIC_HOST=${UNIT_HOST}
Environment=PORT=$CHOSEN_PORT
$CHROME_LINE
ExecStart=/usr/bin/xvfb-run -a -s "-screen 0 1280x900x24" $NODE_BIN $APP_DIR/server.js
Restart=always
RestartSec=3
KillMode=mixed
TimeoutStopSec=15
LimitNOFILE=65535
StandardOutput=append:${UNIT_LOG}
StandardError=append:${UNIT_LOG}

[Install]
WantedBy=multi-user.target
UNIT_EOF

# 安全：后端只允许本机监听，代码里已固定 127.0.0.1
grep -q "0.0.0.0" "$UNIT" && bad "单元里出现 0.0.0.0，后端不应监听公网"
ok "写入 $UNIT"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1

step "8. 启动并做健康检查（失败会自动回滚）"
systemctl restart "$SERVICE"
HEALTH_OK=0
for i in $(seq 1 12); do
  sleep 2
  if curl -s -m 3 "http://127.0.0.1:$CHOSEN_PORT/api/health" | grep -q '"ok":true'; then HEALTH_OK=1; break; fi
  printf '  ... 等待启动（%s/12）\n' "$i"
done

if (( HEALTH_OK == 0 )); then
  bad "服务在 $CHOSEN_PORT 上没有通过健康检查"
  echo "  最近日志："
  tail -8 "${UNIT_LOG}" 2>/dev/null | sed "s/^/    /"
  rollback_install restore
  echo "  已回滚到安装前状态。排查后可用 --dry-run 再试。"
  exit 4
fi

ok "健康检查通过"
curl -s "http://127.0.0.1:$CHOSEN_PORT/api/health" | sed "s/^/  /"
echo
if [[ -n "$DOMAIN" ]]; then
  step "9. 配置 Nginx 站点（$DOMAIN → 127.0.0.1:$CHOSEN_PORT）"
  NGINX_CREATED=1
  # 证书路径：默认 Let's Encrypt；宝塔等面板可用 SSL_CERT= SSL_KEY= 覆盖
  SSL_CERT="${SSL_CERT:-/etc/letsencrypt/live/$DOMAIN/fullchain.pem}"
  SSL_KEY="${SSL_KEY:-/etc/letsencrypt/live/$DOMAIN/privkey.pem}"
  [[ -f "$SSL_CERT" ]] || warn "证书文件不存在：$SSL_CERT（Nginx 校验会失败，站点配置将被撤销；可加 SSL_CERT= SSL_KEY= 指定已有证书）"
  cat > "$NGINX_CONF" <<NGX_EOF
server {
    listen 80;
    server_name \$DOMAIN;
    location ^~ /.well-known/acme-challenge/ { root $APP_DIR/public; allow all; }
    location / { return 301 https://\$host\$request_uri; }
}

server {
    listen 443 ssl;
    http2 on;
    server_name \$DOMAIN;
    root $APP_DIR/public;
    index index.html;

    ssl_certificate     $SSL_CERT;
    ssl_certificate_key $SSL_KEY;

    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;

    location /api/ {
        proxy_pass http://127.0.0.1:$CHOSEN_PORT;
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

    location ~* \.(?:css|js|svg|woff2?|png|jpe?g|webp|gif|ico)\$ {
        expires 7d;
        add_header Cache-Control "public";
        try_files \$uri =404;
    }

    location = /index.html { add_header Cache-Control "no-cache, must-revalidate"; }
    location ~ /\.(?!well-known) { return 404; }
    location / { try_files \$uri \$uri/ /index.html; }
}
NGX_EOF
  if nginx -t >/dev/null 2>&1; then
    nginx_reload
    ok "Nginx 校验通过并已重载"
  else
    bad "Nginx 配置校验失败，撤销刚才的站点配置"
    nginx -t 2>&1 | tail -4 | sed "s/^/    /"
    if [[ -n "$BACKUP_NGINX" && -f "$BACKUP_NGINX" ]]; then cp -f "$BACKUP_NGINX" "$NGINX_CONF"; else rm -f "$NGINX_CONF"; fi
    NGINX_CREATED=0
    nginx -t >/dev/null 2>&1 && nginx_reload
    warn "站点未配置；服务本身已在 127.0.0.1:$CHOSEN_PORT 正常运行"
    echo "  证书不存在时先签：certbot certonly --webroot -w $APP_DIR/public -d $DOMAIN"
  fi
fi

step "10. 记录安装状态（供 --rollback 使用）"
cat > "$STATE_FILE" <<STATE_EOF
SERVICE=$SERVICE
APP_DIR=$APP_DIR
CHOSEN_PORT=$CHOSEN_PORT
DOMAIN=$DOMAIN
NGINX_CONF=$NGINX_CONF
BACKUP_UNIT=$BACKUP_UNIT
BACKUP_NGINX=$BACKUP_NGINX
NGINX_CREATED=$NGINX_CREATED
UPGRADE=$UPGRADE
INSTALLED_AT=$(date -Iseconds)
STATE_EOF
chmod 600 "$STATE_FILE"
ok "$STATE_FILE"
step "安装完成"
echo "  服务名    ：$SERVICE"
echo "  后端端口  ：127.0.0.1:$CHOSEN_PORT（不对外）"
echo "  应用日志  ：$UNIT_LOG"
echo "  安装记录  ：$STATE_FILE"
echo "  本机访问  ：http://127.0.0.1:$CHOSEN_PORT/"
[[ -n "$DOMAIN" ]] && echo "  对外地址  ：https://$DOMAIN/"
echo "  冒烟测试  ：BASE=http://127.0.0.1:$CHOSEN_PORT bash tools/smoke.sh"
echo "  回滚      ：sudo bash deploy/install.sh --rollback"
echo
echo "  安全提示："
echo "   · 后端只监听 127.0.0.1，公网只能经 Nginx 访问"
echo "   · .state/secret.key 已设为 0700 目录，迁移时不要提交到仓库"
echo "   · 限流：解析 40 次/小时/IP、打包 30 次/小时/IP（代码内置）"

if has firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then
  echo "   · firewalld 在运行：记得放行 80/443"
elif has ufw && ufw status 2>/dev/null | grep -q "Status: active"; then
  echo "   · ufw 已启用：记得放行 80/443"
fi

exit 0

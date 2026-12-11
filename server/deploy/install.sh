#!/usr/bin/env bash
# Cài Zalo AI CFC lên máy chủ Ubuntu/Debian mới (chạy bằng quyền root):
#   curl -fsSL https://raw.githubusercontent.com/minhanh1611bsc-cyber/zalo-agent-cfc/main/server/deploy/install.sh | sudo bash
# Script hỏi mật khẩu và khóa Claude ngay trên máy chủ (không hiện chữ khi gõ) – không ai khác nhìn thấy.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Hãy chạy bằng sudo/root."; exit 1; }
REPO="https://github.com/minhanh1611bsc-cyber/zalo-agent-cfc.git"
APP=/opt/zalo-agent; DATA=/var/lib/zalo-agent; USER_=zaloagent

echo "==> Cài gói cần thiết"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y >/dev/null
apt-get install -y curl git ca-certificates ufw debian-keyring debian-archive-keyring apt-transport-https gpg >/dev/null
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y nodejs >/dev/null
fi
echo "Node $(node -v)"

id "$USER_" >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin "$USER_"
mkdir -p "$DATA"; chown "$USER_:$USER_" "$DATA"; chmod 700 "$DATA"

echo "==> Tải mã nguồn"
git config --global --add safe.directory "$APP/repo" 2>/dev/null || true
if [ -d "$APP/repo/.git" ]; then git -C "$APP/repo" pull --ff-only; else mkdir -p "$APP"; git clone --depth 1 "$REPO" "$APP/repo"; fi
(cd "$APP/repo/server" && npm install --omit=dev --no-audit --no-fund >/dev/null)
chown -R "$USER_:$USER_" "$APP"

ENVF="$APP/.env"
if [ ! -f "$ENVF" ]; then
  echo "==> Thiết lập bí mật (gõ xong bấm Enter, chữ sẽ không hiện)"
  while :; do read -r -s -p "Mật khẩu đăng nhập trang quản trị (>= 12 ký tự): " PW </dev/tty; echo; [ "${#PW}" -ge 12 ] && break; echo "Mật khẩu quá ngắn."; done
  read -r -s -p "Khóa Claude API (bắt đầu bằng sk-ant-): " KEY </dev/tty; echo
  umask 077
  printf 'APP_PASSWORD=%s\nANTHROPIC_API_KEY=%s\nPORT=3000\nHOST=127.0.0.1\nDATA_DIR=%s\n' "$PW" "$KEY" "$DATA" > "$ENVF"
  chown "$USER_:$USER_" "$ENVF"; chmod 600 "$ENVF"
else echo "Đã có $ENVF, giữ nguyên."; fi

cat > /etc/systemd/system/zalo-agent.service <<UNIT
[Unit]
Description=Zalo AI CFC
After=network-online.target
Wants=network-online.target
[Service]
User=$USER_
WorkingDirectory=$APP/repo/server
EnvironmentFile=$ENVF
ExecStart=$(command -v node) server.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload; systemctl enable --now zalo-agent >/dev/null

echo "==> Bật HTTPS (Caddy)"
IP=$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')
DEFAULT_DOMAIN="$(echo "$IP" | tr . -).sslip.io"
read -r -p "Tên miền trỏ về máy chủ này (Enter = dùng $DEFAULT_DOMAIN miễn phí): " DOMAIN </dev/tty || true
DOMAIN=${DOMAIN:-$DEFAULT_DOMAIN}
if ! command -v caddy >/dev/null; then
  rm -f /etc/apt/sources.list.d/caddy.list
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o /etc/apt/sources.list.d/caddy-stable.list
  chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y >/dev/null; apt-get install -y caddy >/dev/null
fi
printf '%s {\n  encode gzip\n  reverse_proxy 127.0.0.1:3000\n}\n' "$DOMAIN" > /etc/caddy/Caddyfile
systemctl reload caddy 2>/dev/null || systemctl restart caddy

echo "==> Tường lửa: chỉ mở SSH (cổng hiện tại), HTTP, HTTPS"
SSHP=$(sshd -T 2>/dev/null | awk '/^port /{print $2}' | head -1); SSHP=${SSHP:-22}
for p in 22 "$SSHP" $(echo "${SSH_CONNECTION:-}" | awk '{print $4}'); do [ -n "$p" ] && ufw allow "$p/tcp" >/dev/null; done
ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw --force enable >/dev/null

sleep 2
systemctl is-active --quiet zalo-agent && echo "XONG. Mở: https://$DOMAIN  (đăng nhập bằng mật khẩu vừa đặt, rồi vào 'Kết nối Zalo' quét mã QR)" || { echo "Dịch vụ chưa chạy, xem: journalctl -u zalo-agent -n 50"; exit 1; }

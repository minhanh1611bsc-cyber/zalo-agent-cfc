#!/usr/bin/env bash
# Cập nhật lên bản mới nhất: sudo bash /opt/zalo-agent/repo/server/deploy/update.sh
set -euo pipefail
git config --global --add safe.directory /opt/zalo-agent/repo 2>/dev/null || true
git -C /opt/zalo-agent/repo pull --ff-only
(cd /opt/zalo-agent/repo/server && npm install --omit=dev --no-audit --no-fund >/dev/null)
chown -R zaloagent:zaloagent /opt/zalo-agent
systemctl restart zalo-agent && echo "Đã cập nhật và khởi động lại."

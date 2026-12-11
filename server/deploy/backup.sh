#!/usr/bin/env bash
# Tạo bản sao lưu dữ liệu (kiến thức, nhóm, bài đăng, phiên Zalo) vào 1 file: sudo bash backup.sh
set -euo pipefail
OUT="/root/zalo-agent-backup-$(date +%F).tar.gz"
tar -czf "$OUT" -C /var/lib zalo-agent && chmod 600 "$OUT" && echo "Đã lưu $OUT (có chứa phiên đăng nhập Zalo, giữ kín)."

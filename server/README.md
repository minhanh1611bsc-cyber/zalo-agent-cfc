# Zalo AI CFC – một ứng dụng duy nhất

Một chương trình chạy 24/7 trên 1 máy chủ nhỏ, gồm:

- **Trang quản trị web** (kiến thức, quy tắc, khách hàng, chat thử, nhóm Zalo, bài đăng, hoạt náo, nhật ký).
- **Bot Zalo** (thư viện `zca-js`, đăng nhập số hotline bằng mã QR hiện ngay trên web).
- **Trả lời khách** nhắn riêng; **trả lời trong nhóm khi được tag** (bật/tắt từng nhóm).
- **Đăng bài kèm ảnh** vào các nhóm khách hàng, hẹn giờ, nghỉ ngẫu nhiên 25–60 giây giữa các nhóm.
- **Hoạt náo nhóm nội bộ** (FCER Relax): chào sáng/tối, sinh nhật (có tag), chúc mừng doanh số, chào thành viên mới.

Dữ liệu nằm trong một file `db.json` + thư mục ảnh trên máy chủ (không phụ thuộc dịch vụ ngoài, không giới hạn lượt đọc/ghi).
Chỉ gọi ra ngoài tới Zalo và Claude API.

## Cài lên máy chủ (một lần)

1. Thuê 1 VPS Ubuntu 22.04/24.04 (1 vCPU, 1–2 GB RAM là đủ, khoảng 100–135k đ/tháng). **Việc thuê/thanh toán do chủ tài khoản tự làm.**
2. Đăng nhập SSH vào máy chủ, chạy:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/minhanh1611bsc-cyber/zalo-agent-cfc/main/server/deploy/install.sh | sudo bash
   ```
   Script hỏi mật khẩu quản trị và khóa Claude **ngay trên máy chủ** (chữ không hiện khi gõ), cài Node, dịch vụ tự khởi động lại, HTTPS tự động (Caddy; không có tên miền thì dùng địa chỉ miễn phí dạng `1-2-3-4.sslip.io`) và tường lửa.
3. Mở địa chỉ script in ra → đăng nhập → **Kết nối Zalo** → quét mã QR bằng Zalo của số hotline.
4. Vào **Nhập dữ liệu từ app cũ** nếu muốn mang kiến thức đã dạy từ app Vercel sang (hoặc dùng bộ 120 mục mẫu có sẵn).

Cập nhật: `sudo bash /opt/zalo-agent/repo/server/deploy/update.sh` · Sao lưu: `sudo bash /opt/zalo-agent/repo/server/deploy/backup.sh` · Xem log: `journalctl -u zalo-agent -f`.

## Chạy thử trên máy tính

```bash
cd server && npm install
cp .env.example .env   # điền APP_PASSWORD (>= 8 ký tự) và ANTHROPIC_API_KEY
npm start              # http://127.0.0.1:3000
npm test               # kiểm thử tự động (không gọi Claude/Zalo thật)
```

## Lưu ý an toàn

- Dùng thư viện Zalo không chính thức nên có rủi ro bị Zalo hạn chế tài khoản; vì vậy bài đăng có nhịp chậm, hoạt náo có giờ yên tĩnh, giới hạn số tin mỗi ngày.
- Chỉ nên có **một** nơi chạy bot cho cùng một số Zalo (tắt bot trên máy Mac trước khi bật trên máy chủ).
- `session.json` (phiên đăng nhập Zalo) và `.env` là bí mật: không đưa lên GitHub, không gửi cho ai.

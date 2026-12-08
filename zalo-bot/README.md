# Bot Zalo hotline CFC Vietnam

Chương trình này đăng nhập vào **số Zalo hotline** và tự trả lời khách. Câu trả lời dựa trên kiến thức và quy tắc trong app https://zalo-agent-cfc.vercel.app. Sửa kiến thức trên web, hoặc dạy bằng lệnh qua Zalo, thì bot dùng ngay từ tin nhắn tiếp theo.

> ⚠️ Zalo không có API chính thức cho tài khoản cá nhân. Bot dùng thư viện không chính thức `zca-js`, giả lập Zalo Web. Zalo có thể khóa số nếu phát hiện. Không mở Zalo Web (chat.zalo.me) bằng số hotline khi bot đang chạy, vì Zalo chỉ cho một phiên web.

## Chạy lần đầu
1. Cài Node.js 20 trở lên (https://nodejs.org).
2. Trong thư mục này, chạy: `npm install`
3. Chép `env.example` thành `.env`, rồi điền `APP_PASSWORD` (cùng mật khẩu đăng nhập web).
4. Chạy: `npm start`
5. File `qr.png` sẽ mở ra. Trên điện thoại đang đăng nhập **số hotline**, mở Zalo, chọn Quét QR, quét mã rồi bấm Xác nhận.
6. Bot báo "Bot đang nghe tin nhắn". Giữ cửa sổ này mở. Phiên đăng nhập được lưu ở `session.json`, lần sau không cần quét lại.

## Dạy bot qua Zalo cá nhân
1. Từ Zalo cá nhân của bạn, nhắn vào số hotline: `/dangky <mật khẩu app>`
2. Gõ `/huongdan` để xem các lệnh. Ví dụ: `/day Có học thử không? | Dạ hiện khóa chưa có buổi học thử ạ…`

Số hotline cũng có thể tự nhắn lệnh vào mục "Cloud của tôi".

## Bot tự làm gì
- Gom các tin khách nhắn liên tiếp, đợi 5 giây rồi trả lời một lần.
- Khi nhân viên nhắn tay với một khách, bot im lặng với khách đó trong số giờ cài trên web (mặc định 2 giờ).
- Câu bot không trả lời được thì ghi vào mục **Cần xử lý**. Khách để lại số điện thoại thì ghi vào mục **Khách hàng**.
- Bật hoặc tắt bot: trên web vào Cài đặt bot, hoặc gõ lệnh `/botoff`, `/boton`.
- Không trả lời tin trong nhóm, không trả lời ảnh hay sticker.

## Chạy 24/7
Máy chạy bot phải luôn bật và có mạng. Nên thuê một máy chủ nhỏ (VPS Ubuntu, khoảng 100–200 nghìn đồng/tháng), rồi:
```
npm install -g pm2
pm2 start bot.js --name cfc-zalo-bot
pm2 save && pm2 startup
```
Lần đầu cần quét QR: chạy `npm start` để quét xong, bấm Ctrl+C để dừng, rồi mới chạy pm2. Có thể chép sẵn file `session.json` từ máy đã quét sang máy chủ.

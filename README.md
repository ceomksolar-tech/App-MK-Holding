# MK Chat — Ứng dụng chat nội bộ

Phần mềm chat nhỏ gọn cho nhân viên công ty (khoảng 10 người), chạy trên trình duyệt — dùng được cả máy tính và điện thoại.

![Giao diện](docs/screenshot.png)

## Tính năng
- **Kênh chung** cho cả công ty và **nhắn tin riêng 1-1** giữa từng nhân viên
- Trạng thái **online / offline**, hiển thị "đang nhập..."
- **Gửi hình ảnh và video** — chọn nhiều tệp một lúc, xem trước và có thanh tiến trình khi tải lên; video phát và tua ngay trong khung chat; bấm ảnh để phóng to / tải về
- Gửi tài liệu bất kỳ (Word, Excel, PDF, zip...), tối đa **200MB/tệp**
- Kéo thả tệp vào khung chat, hoặc dán ảnh bằng Ctrl+V; trên điện thoại có thể chụp ảnh / quay video gửi luôn
- Đếm **tin chưa đọc**, **thông báo** trên trình duyệt khi có tin mới
- **Thu hồi** tin nhắn của mình
- Lưu lịch sử tin nhắn (không mất khi tắt máy chủ)
- Đăng nhập bằng tài khoản riêng, mật khẩu được mã hoá; nhân viên tự đổi mật khẩu
- **Admin** thêm / xoá nhân viên ngay trong ứng dụng
- Tự động chế độ sáng / tối theo máy

## Cài đặt & chạy
Cần cài [Node.js](https://nodejs.org) phiên bản 18 trở lên.

```bash
npm install
npm start
```

Mở trình duyệt: **http://localhost:3000**

Lần chạy đầu tiên hệ thống tự tạo tài khoản quản trị:
- Tên đăng nhập: `admin`
- Mật khẩu: `admin123` → **hãy đổi ngay** (menu ⋯ → Đổi mật khẩu)

## Thêm nhân viên
**Cách 1 (trong ứng dụng):** đăng nhập admin → menu ⋯ → *Quản lý nhân viên* → nhập tên đăng nhập, họ tên, mật khẩu ban đầu.

**Cách 2 (dòng lệnh):**
```bash
npm run add-user -- lan.nguyen "Nguyễn Thị Lan" matkhau123
npm run add-user -- giamdoc "Giám Đốc" matkhau123 admin
```

## Cho nhân viên khác truy cập
- **Cùng mạng văn phòng (LAN):** chạy trên một máy cố định, nhân viên mở `http://<IP-máy-chủ>:3000` (ví dụ `http://192.168.1.10:3000`). Xem IP bằng `ipconfig` (Windows) hoặc `ip addr` (Linux/Mac).
- **Truy cập từ xa / qua Internet:** đưa lên một máy chủ (VPS) hoặc dịch vụ như Render, Railway, Fly.io. Nên dùng HTTPS khi chạy qua Internet.
- Đổi cổng: `PORT=8080 npm start`
- Đổi dung lượng tệp tối đa (MB): `MAX_UPLOAD_MB=500 npm start`
- Nếu đặt sau Nginx, nhớ tăng `client_max_body_size` (vd `200m`) để gửi được video lớn.

## Dữ liệu
Toàn bộ dữ liệu nằm trong thư mục `data/`:
- `users.json` — tài khoản nhân viên
- `messages.json` — lịch sử tin nhắn
- `sessions.json` — phiên đăng nhập
- `uploads/` và `uploads.json` — ảnh, video, tệp đã gửi (chỉ người trong cuộc trò chuyện mới xem được)

Sao lưu định kỳ bằng cách copy thư mục `data/`. Video chiếm nhiều dung lượng, nên để ý ổ đĩa máy chủ.

## Cấu trúc
```
server.js          Máy chủ (Express + Socket.IO)
public/            Giao diện web (HTML/CSS/JS)
scripts/           Công cụ thêm nhân viên, mã hoá mật khẩu
data/              Dữ liệu (tự tạo khi chạy)
```

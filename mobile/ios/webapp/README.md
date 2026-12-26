# Cách C — Chặn ads YouTube qua "webapp" trên iOS (không cần proxy, không cần cert)

Đây là trả lời cho câu "có cách nào proxy qua webapp cho iOS không". Có — và nó
thường **nhẹ nhàng nhất**: không mua app proxy, không cài CA cert MITM, không
sideload. Bạn dùng YouTube **trong trình duyệt** (chạy như một app qua "Thêm vào
MH chính"), và chặn ads ngay trong trang.

Có 3 kiểu, từ dễ đến "của riêng mình":

## C1. Web frontend proxy YouTube (dễ nhất, 0 cài đặt)
Mở trong Safari rồi *Chia sẻ → Thêm vào MH chính*:
- **Piped** — `piped.video` (và nhiều instance khác)
- **Invidious** — chọn một instance đang hoạt động

Các site này **proxy YouTube ở server và đã bỏ ads sẵn**. Chạy như app (PWA).
- Ưu: không cài gì, không cert, không account.
- Nhược: là bên thứ ba; YouTube đôi khi chặn instance → giật/lỗi; không đăng nhập
  tài khoản của bạn; không phải lúc nào cũng có chất lượng cao nhất.

## C2. Trình duyệt có extension (chặn ads bằng uBlock)
- **Orion** (miễn phí, của Kagi) chạy được extension Chrome/Firefox trên iOS:
  cài **uBlock Origin** → mở `youtube.com` → sạch ads. Thêm vào MH chính thành app.
- Ưu: dùng YouTube thật, đăng nhập được, uBlock mạnh.
- Nhược: không phải code của mình; phụ thuộc Orion + bộ lọc uBlock cập nhật.

## C3. Userscript — chạy ĐÚNG code của dự án này (`scrub.js` đã port)
File: **[`yt-ad-scrubber.user.js`](yt-ad-scrubber.user.js)** — bản port userscript
của `extension/scrub.js`. Chặn ads bằng đúng 2 lớp của extension desktop:
(1) xóa mô tả ads khỏi player response (hook `JSON.parse` + `fetch`/`XHR`),
(2) tự kết thúc ad nếu lọt lên màn hình.

### Cài trên iOS Safari (app "Userscripts", miễn phí)
1. Cài app **Userscripts** từ App Store.
2. *Cài đặt iOS → Safari → Tiện ích* → bật **Userscripts**, cho phép nó chạy trên
   `youtube.com` (chọn "Luôn cho phép").
3. Mở app Userscripts → đặt một thư mục lưu script → **thêm script mới** và dán
   toàn bộ nội dung `yt-ad-scrubber.user.js` (hoặc trỏ tới file này nếu dùng raw URL
   GitHub). Lưu.
4. Mở Safari → `youtube.com`. Mẹo: bấm **aA → Request Desktop Website** để có player
   desktop (`#movie_player`) cho lớp "kill ad" chạy tốt nhất. Lớp xóa mô tả ads thì
   chạy cả trên bản mobile web.
5. *Chia sẻ → Thêm vào MH chính* → có icon YouTube "webapp" sạch ads.

### Cài trên Orion (thay cho Safari)
Orion cũng cài được userscript manager (Violentmonkey/Tampermonkey từ store Chrome)
→ thêm `yt-ad-scrubber.user.js` tương tự.

### Kiểm tra chạy đúng
Mở Console (hoặc trong Userscripts bật log) sẽ thấy dòng
`[YT-Ad-Scrubber] v1.6.1-beta-ios active`. Gõ `window.__ytas` xem số liệu
`blocks` (số lần xóa mô tả ads) và `adsKilled`.

### Lưu ý kỹ thuật
- Userscript mặc định chạy **sandbox riêng**, không thấy `JSON.parse`/`fetch` của
  trang. File này tự **inject `<script>` vào trang** ở `document-start` để hook đúng
  world — nên mới chặn được như extension. (Chi tiết trong đầu file.)
- Đây là **bản port**, giữ đồng bộ với `extension/scrub.js`. Khi sửa logic chặn ads,
  sửa cả hai nơi.
- Không mở được bitrate Premium (gated phía server) — giống desktop và các cách iOS khác.

---

## So sánh nhanh 3 kiểu
| | C1 Piped/Invidious | C2 Orion+uBlock | C3 Userscript (code của mình) |
|---|---|---|---|
| Cài đặt | 0 (chỉ mở web) | Cài Orion + uBlock | Cài Userscripts + dán script |
| Dùng tài khoản YouTube | Không | Có | Có |
| Code của dự án | Không | Không | **Có** (`scrub.js` port) |
| Phụ thuộc bên thứ ba | Cao (instance) | Trung bình | Thấp |
| Độ bền khi YT đổi | Thấp–TB | TB | TB (ta tự vá) |

**Gợi ý:** muốn thử ngay 10 giây → **C1 Piped**. Muốn dùng YouTube thật + bền →
**C3 userscript** (hoặc C2 nếu ngại dán script).

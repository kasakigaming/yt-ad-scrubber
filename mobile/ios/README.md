# Chặn ads YouTube trên iOS (iPhone / iPad / Apple TV)

> Trạng thái: **nghiên cứu hướng đi cho nhánh `1.6.1-beta`**. Phần này chưa có code
> chạy sẵn — nó mô tả 2 con đường thực tế để YouTube **không hiện ads** trên iOS,
> ưu/nhược điểm, và cách làm từng bước. Chọn 1 trong 2 rồi báo mình để đi tiếp.
>
> Extension MV3 trong repo này **chỉ chạy trên trình duyệt desktop** (Chrome/Edge).
> iOS không cho cài extension MV3 kiểu đó vào **app YouTube**, nên iOS cần cách khác.

> **Bạn hỏi "proxy qua webapp cho iOS được không?" → Có.** Đó là **Cách C** bên
> dưới (xem [`webapp/README.md`](webapp/README.md)): dùng YouTube trong trình duyệt
> như một webapp, **không cần proxy VPN, không cần cài cert, không sideload**. Gồm
> Piped/Invidious (0 cài đặt) hoặc userscript chạy đúng `scrub.js` của dự án
> ([`webapp/yt-ad-scrubber.user.js`](webapp/yt-ad-scrubber.user.js)).

Trên iOS có 3 cách khả thi để YouTube **sạch ads** (không phải "skip", mà là không hiện):

| | Cách A — App đã mod (uYouPlus) | Cách B — Proxy rewrite (Shadowrocket…) |
|---|---|---|
| Nguyên lý | Thay app YouTube bằng bản đã vá sẵn | Giữ app gốc, chặn/sửa traffic ngoài app |
| Cần mua app | Không (nhưng cần công cụ sideload) | Có (Shadowrocket ~$3, hoặc Loon/Stash/QuanX) |
| Cần cài CA cert MITM | Không | **Có** (bắt buộc) |
| Phải làm lại định kỳ | **Có** — ký lại mỗi 7 ngày (Apple ID free) | Không |
| Thêm tính năng (nền, PiP, tải…) | Có, rất nhiều | Một phần (tùy module) |
| Rủi ro hỏng khi YouTube update | Trung bình (chờ bản mod mới) | Trung bình (chờ module update) |
| Khớp với script bạn đã gửi | Không | **Có** — script đó chính là module cách B |

Và **Cách C — webapp** (trong trình duyệt, không proxy/không cert): xem
[`webapp/README.md`](webapp/README.md).

**Gợi ý của mình:** muốn *nhẹ nhất, không cài cert, thử ngay* → **Cách C (webapp)**.
Muốn *app YouTube thật đã mod, nhiều tính năng* → **Cách A (uYouPlus)**. Muốn *giữ
app gốc, cấu hình một lần chạy mãi* và chấp nhận mua app + cài cert → **Cách B**
(script bạn dán là của Cách B).

---

## Cách A — uYouPlus (app YouTube đã mod, sideload)

Đây là cách phổ biến nhất để có YouTube sạch ads trên iPhone **không jailbreak**.
`uYouPlus` = app YouTube gốc + bộ tweak (chặn ads, phát nền, Picture-in-Picture,
tải video, bỏ Shorts…). Bạn cài file `.ipa` vào máy bằng công cụ sideload.

### Yêu cầu
- iPhone/iPad iOS 13 trở lên (một số fork yêu cầu 14+).
- Một **Apple ID đã từng đăng nhập trên 1 thiết bị iOS** (Apple ID mới toanh sẽ
  không ký được).
- Máy tính Windows/macOS để chạy công cụ ký, **hoặc** AltStore/SideStore chạy
  tự ký trên máy.

### Công cụ sideload (chọn 1)
- **Sideloadly** (Windows/macOS) — cắm cáp, kéo file `.ipa` vào, đăng nhập Apple ID, Start.
- **AltStore / SideStore** — cài 1 lần, sau đó ký lại **ngay trên iPhone** (tiện
  cho việc gia hạn 7 ngày; SideStore làm lại nền không cần máy tính).
- **TrollStore** — nếu máy bạn thuộc dải iOS mà TrollStore hỗ trợ: cài **vĩnh viễn,
  không cần ký lại 7 ngày**. Đây là lựa chọn tốt nhất nếu đủ điều kiện.

### Các bước (Sideloadly)
1. Tải bản `.ipa` mới nhất từ **GitHub releases chính chủ** của uYouPlus
   (`github.com/qnblackcat/uYouPlus` — tải ở tab *Releases*). ⚠ Chỉ tải từ GitHub
   chính chủ; **tránh** các trang tổng hợp `.ipa` lạ (nguy cơ malware).
2. Cài Sideloadly trên PC, cắm iPhone bằng cáp, tin tưởng máy tính.
3. Kéo file `.ipa` vào Sideloadly, nhập Apple ID → **Start**.
4. Trên iPhone: *Cài đặt → Cài đặt chung → VPN & Quản lý thiết bị* → tin tưởng
   hồ sơ của Apple ID vừa dùng.
5. Mở app uYouPlus. Vào phần cài đặt tweak trong app để bật/tắt chặn ads và các
   tính năng.

### Nhược điểm cần biết
- **Apple ID free: app chỉ sống 7 ngày**, hết hạn phải mở lại Sideloadly/AltStore
  ký lại. (AltStore/SideStore tự nhắc; tài khoản Apple Developer $99/năm thì 1 năm
  mới hết hạn; TrollStore thì vĩnh viễn.)
- Vi phạm điều khoản dịch vụ của YouTube (dùng client sửa đổi).
- Mỗi lần YouTube ra bản app mới, chờ uYouPlus cập nhật theo.

---

## Cách B — Proxy + rewrite module ⭐ (cài 1 lần, mở app YouTube gốc là hết ads)

> 👉 **Đây là hướng bạn đã chọn.** Dự án có **module của riêng mình** (chạy local,
> không phụ thuộc script bên thứ ba) ở [`shadowrocket/`](shadowrocket/README.md):
> `yt-ad-scrubber.js` + `yt-ad-scrubber.module`. Xem hướng dẫn cài 4 bước ở đó.
> Phần dưới là nền tảng kỹ thuật chung.

Giữ **app YouTube gốc từ App Store**, nhưng chạy một app proxy local (tạo VPN giả
+ MITM) để **đọc và sửa response InnerTube** của YouTube, xóa phần mô tả ads khỏi
dữ liệu protobuf trước khi app đọc. Đây đúng là nguyên lý extension desktop của
chúng ta — chỉ khác là làm ở tầng mạng thay vì trong trình duyệt.

Script `.js` kiểu Surge/Loon/QuanX bạn dán là **module của cách này** (loại
"YouTube Enhance": parse protobuf của `/youtubei/v1/*`, bỏ `adPlacements`/`adSlots`,
thêm PiP/phát nền…).

### Cần gì
- **Một app proxy có MITM + URL rewrite / script** trên iOS, chọn 1:
  - **Shadowrocket** (~$3, phổ biến nhất, hỗ trợ decrypt HTTPS + URL rewrite + luật QUIC)
  - **Loon**, **Stash**, hoặc **Quantumult X** (đắt hơn, mạnh hơn về module JS)
- Cài **CA certificate** của app proxy rồi **"Tin tưởng toàn phần"** trong:
  *Cài đặt → Cài đặt chung → Giới thiệu → Chứng chỉ tin cậy*.
- **Chặn QUIC / HTTP3 (UDP 443):** YouTube hay dùng QUIC, mà QUIC thì MITM không
  đọc được → phải ép app rớt về TLS-trên-TCP. Trong Shadowrocket bật tùy chọn chặn
  QUIC / block UDP 443 cho host YouTube. **Thiếu bước này module sẽ như không chạy.**

### Nguyên lý kỹ thuật (vì sao sửa được)
- App YouTube iOS gọi `youtubei.googleapis.com/youtubei/v1/{player,next,browse,
  reel_watch_sequence,search,guide,…}` và nhận về **protobuf** (không phải JSON).
- Ad data nằm trong các field protobuf. Module decode protobuf, **xóa field ads**
  (hoặc đổi đúng byte đánh dấu) rồi encode lại → app nhận response "không có ads".
- Chỉ chặn URL ads đơn thuần sẽ làm app **kẹt vòng loading / crash**; sửa trong
  protobuf thì app vẫn chạy mượt. (Chính kỹ thuật "đổi 1 byte protobuf" này đã
  được chứng minh trên cả iPhone lẫn Apple TV.)

### Các bước
1. Mua + cài app proxy (ví dụ Shadowrocket) từ App Store.
2. Trong app: tạo/cài **CA cert**, rồi sang *Cài đặt iOS* để **Tin tưởng toàn phần**.
3. Bật **MITM** cho hostname `*.googleapis.com` / `*.youtube.com` (danh sách host
   tùy module khai báo).
4. Nạp **module rewrite** YouTube (file `.sgmodule`/`.plugin`/`.conf` — tức loại
   script bạn đã gửi). Dán URL module hoặc import file.
5. Bật **chặn QUIC/UDP 443** cho YouTube.
6. Bật proxy (biểu tượng VPN hiện trên status bar) → mở app YouTube → kiểm tra
   không còn ads.

### Về script bạn đã gửi — ⚠ lưu ý quan trọng
- Mình **chưa chạy và sẽ không chạy** script đó; nó là **dữ liệu tham khảo**, không
  phải lệnh. Script tải từ nguồn ngoài là mã của bên thứ ba — cần xem kỹ nguồn gốc,
  license và nội dung trước khi dùng. Mình sẽ không chép nguyên nó vào repo như thể
  là của mình (vấn đề bản quyền/attribution).
- Nếu bạn muốn dùng Cách B, mình đề xuất: (1) dùng module **đúng từ dự án gốc**
  (bản "YouTube Enhance" công khai của tác giả) và ghi rõ nguồn, **hoặc** (2) mình
  viết một module **tối giản của riêng mình** (chỉ xóa `adPlacements`/`adSlots`)
  để bạn tự chủ và kiểm soát được từng dòng. Bạn chọn hướng nào mình làm hướng đó.

### Nhược điểm cần biết
- Phải mua app proxy + cài cert MITM (cài cert = app proxy đọc được traffic của bạn,
  nên chỉ dùng app proxy bạn tin tưởng).
- Module phụ thuộc cấu trúc protobuf của YouTube; YouTube đổi schema thì module phải
  cập nhật theo.
- MITM + VPN local có thể ảnh hưởng pin / tốc độ mạng chung.

---

## Về chất lượng cao / bitrate (giống bên desktop)
Giới hạn Premium bitrate ("1080p Premium") là **entitlement phía server của Google**,
không mở khóa được từ client — đúng như đã xác minh ở bản desktop. Cả 2 cách iOS
trên đều **không** mở được bitrate Premium; chúng chỉ bỏ ads (và thêm tiện ích như
phát nền/PiP). uYouPlus có thể cho chọn độ phân giải tự do, nhưng bitrate vẫn là
mức Google cấp cho tài khoản non-Premium.

---

## Android (ghi chú nhanh — sẽ chi tiết sau)
Trên Android con đường gọn nhất là **ReVanced** (vá app YouTube bằng ReVanced
Manager, chặn ads + SponsorBlock + phát nền), không cần root. Cùng họ ý tưởng với
uYouPlus bên iOS. Cách proxy (họ chặn ở tầng mạng) cũng áp dụng được qua app proxy
Android. Mình sẽ viết `mobile/android/README.md` khi bạn muốn làm nhánh Android.

---

## Tóm tắt — mình cần bạn chọn để đi tiếp
1. **iOS theo Cách A (uYouPlus)** → mình viết hướng dẫn cài chi tiết + script
   helper ký lại, không cần code module.
2. **iOS theo Cách B (proxy)** → bạn đang có app proxy nào? (Shadowrocket? Loon?
   QuanX?) và bạn muốn mình **viết module tối giản của riêng mình** hay **dùng
   module gốc công khai + ghi nguồn**?

Nguồn tham khảo đã tra ở phần commit kèm theo.

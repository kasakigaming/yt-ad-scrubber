# Cách B — Module Shadowrocket "của riêng mình" (mở app YouTube gốc là hết ads)

Đây là cách bạn muốn: **cài một lần, rồi chỉ mở app YouTube gốc**. Không dùng script
của người khác — đây là **module của chính dự án**, chạy **hoàn toàn local** trên máy
(không server bên thứ ba).

- `yt-ad-scrubber.js` — bộ gỡ ads: parse protobuf InnerTube và xóa các message ads,
  rồi đóng gói lại. **An toàn tuyệt đối cho video**: lỗi parse là trả nguyên response.
- `yt-ad-debug.js` — trang debug: mở `http://ytas.debug/` trong Safari để xem module
  đã làm gì và **copy mã debug** gửi mình (không cần packet capture).
- `yt-ad-scrubber.module` — manifest Shadowrocket (MITM host + 2 luật script).

> ✅ **Cài nhanh:** các file đã được đưa lên một gist công khai sẵn sàng nạp vào
> Shadowrocket. Dán URL module này vào *Config → Modules → ＋*:
> ```
> https://gist.githubusercontent.com/kasakigaming/e056f669ce289d6250024e3bfca76eac/raw/yt-ad-scrubber.module
> ```
> (Module đã trỏ `script-path` tới 2 script trong cùng gist — không cần sửa gì.)

> ⚠ **Trạng thái: beta, CHƯA test trên iPhone thật.** Codec đã test bằng protobuf
> tổng hợp (gỡ đúng message ads, giữ nguyên nội dung, đóng gói lại hợp lệ), nhưng
> response thật của app YouTube iOS có thể cần **1 lần tinh chỉnh** (xem *Tinh chỉnh*).

## Nguyên lý (vì sao không cần biết .proto nội bộ của YouTube)
App YouTube nói chuyện bằng **protobuf** — chỉ mang *số field*, không mang tên, nên
không thể tìm chữ "adPlacements". Thay vào đó module **parse wire-format protobuf
tổng quát** và **xóa message nhỏ nhất chứa trực tiếp một "dấu hiệu ads"** (vd
`/pagead/`, `doubleclick`), rồi tính lại độ dài và đóng gói lại. Dựa trên *nội dung*
nên không vỡ khi YouTube đổi số field. (Cùng ý tưởng với `extension/scrub.js` bên
desktop, chỉ khác định dạng là protobuf thay vì JSON.)

## Cài đặt (4 bước, một lần)
1. **Cài Shadowrocket** (App Store).
2. **CA cert**: Shadowrocket → bật HTTPS decryption → *Generate CA* → cài, rồi
   *Cài đặt iOS → Cài đặt chung → Giới thiệu → Chứng chỉ tin cậy* → **Tin tưởng toàn phần**.
3. **Nạp module**: Shadowrocket → *Config → Modules → +* → dán **URL raw** của
   `yt-ad-scrubber.module`.
   - `script-path=yt-ad-scrubber.js` trong module trỏ tới file `.js` cạnh nó. Nếu bạn
     để module trên một raw URL công khai, đổi `script-path` thành **URL raw đầy đủ**
     của `yt-ad-scrubber.js` (vì repo đang private, Shadowrocket không tải được raw
     private). Hai lựa chọn:
     - Đưa 2 file lên một nơi công khai (gist/raw) rồi dùng URL đó, **hoặc**
     - Trong Shadowrocket thêm `yt-ad-scrubber.js` như **file local** rồi để
       `script-path=yt-ad-scrubber.js`.
4. **Chặn QUIC (UDP 443)** cho YouTube — **BẮT BUỘC**. App ưu tiên QUIC/HTTP3 mà MITM
   không đọc được; thiếu bước này module như không chạy. Trong Shadowrocket bật
   *Block QUIC*, hoặc thêm luật REJECT UDP 443 tới host API/video của Google.

Xong → bật Shadowrocket (icon VPN) → **mở app YouTube gốc**, không đụng gì thêm.

## Copy debug (theo dõi khi bấm vào app YouTube) ⭐
Giống nút debug bên extension desktop, nhưng cho iOS — không cần popup, không cần
packet capture:
1. Dùng app YouTube như bình thường (phát vài video có ads).
2. Mở Safari → vào **`http://ytas.debug/`** (http, **không** https).
3. Trang hiện bảng: mỗi response (player/next/…) đã **gỡ bao nhiêu message ads**,
   **marker** nào khớp, và **cấu trúc field gốc** (`no:wt`). Hàng màu cam = nghi còn
   lọt ads.
4. Bấm **Copy mã debug** (`YTASIOS1:…`) → gửi mình. Mình giải mã để biết chính xác
   module đang chặn/bỏ sót gì và chốt field ads cần gỡ.
   - `http://ytas.debug/clear` để xoá log; tắt ghi log thì đặt `var DIAG = false;`
     trong `yt-ad-scrubber.js`.
   - Mã debug **chỉ chứa** kích thước + cấu trúc field + marker — **không** có
     URL/cookie/token/thông tin tài khoản.

> Trang này chạy nhờ luật `yt-ad-debug` (http-request tới `ytas.debug`) trong module.
> Là http thường nên không cần cert cho trang này.

## Kiểm tra / Tinh chỉnh
- Mở `yt-ad-scrubber.js`, đặt `var DEBUG = true;` để in ra những gì bị gỡ (kích thước
  + dấu hiệu khớp). Xem log trong Shadowrocket.
- **Nếu còn sót ads:** cần một mẫu response thật để chỉnh chính xác. Trong Shadowrocket
  bật *Capture/Logging*, phát một video có ads, lấy response của `/youtubei/v1/player`
  (hoặc `/next`), lưu lại **dưới dạng nhị phân/hex**. Gửi mình **cấu trúc field** (số
  field + độ dài; **đừng** gửi cookie/token/`Authorization`/`SAPISID` — chỉ cần thân
  response của player) → mình bổ sung đúng số field vào `AD_FIELD_NUMBERS` hoặc thêm
  marker.
  - Tự chỉnh được: thêm số field ads vào `AD_FIELD_NUMBERS` (vd `{ "player": [N] }`)
    hoặc thêm marker vào mảng `MARKERS`.

## Giới hạn & lưu ý
- Chưa test trên máy thật; nguyên tắc thiết kế là **không bao giờ làm hỏng video**
  (lỗi → passthrough). Trường hợp xấu nhất là *ads lọt*, không phải *video hỏng*.
- API script nhị phân hơi khác nhau giữa các app proxy. File viết theo quy ước
  `$response.bodyBytes` + `binary-body-mode=1` (Shadowrocket/Surge/Loon). Quantumult X
  dùng `$done({ bodyBytes })` tương tự. Cần Shadowrocket bản đủ mới hỗ trợ binary body.
- SSAP/SSDAI (ads ghép thẳng vào luồng video phía server) không gỡ được ở tầng này —
  giống hạn chế bên desktop.
- Không mở được bitrate Premium (gated phía server Google).
- Cài CA cert = app proxy đọc được traffic của bạn → chỉ dùng app proxy bạn tin tưởng.

## Nếu muốn một bản "chạy ngay" trong lúc chờ tinh chỉnh
Các module cộng đồng (dựa trên script Maasea) đã chạy ổn định nhiều năm, có thể dùng
tạm làm đối chiếu — nhưng là code bên thứ ba, không phải của mình:
- https://github.com/AT0KI/yt-adblock-own
- https://github.com/libertydragonn/youtube-adblock-module (bản local hoàn toàn)

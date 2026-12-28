# Free Distribution Listing

Use this copy for the GitHub repository and GitHub Releases. This project is not
distributed through the Chrome Web Store.

## Name

Copy Text Without Selecting

## Tagline

Copy text from web pages with a modifier-assisted click, without selecting it first.

## Short description

A free, local-first Chrome MV3 extension for fast text copying, local history,
keyboard shortcuts, and developer-friendly text transforms.

## Long description

Copy Text Without Selecting removes the drag-to-select step from everyday web
copying. Hold the configured modifier key and click a page target to copy its
useful text. Links can be copied as Markdown, visible text, or a resolved URL,
with click-tracking parameters removed; tables as TSV; and form controls as
their current values. A short toast says what was copied.

The popup provides quick site controls and recent history. The options page adds
excluded-domain management, search and filters, local analytics, language
selection, safe handling for editable surfaces, and smart actions for JSON,
SQL, JWT, timestamps, case conversion, and Base64. Settings and history can be
exported to a backup file and imported again, for example after reinstalling.
Collect mode joins several copies into one clipboard entry, a double-click with
the copy modifier copies a link that opens the page at that text, and the popup
can unlock copying on sites that block selection or right-click. The toolbar
icon counts collected copies, links to text that repeats on the page open the
copy that was clicked, and the options page lists unlocked sites.

Text is copied the way the page lays it out, with its lines, list numbers, and
table columns. Scrolling down with the copy modifier narrows a table or list to
one cell or item, and KaTeX and MathJax 4 formulas are copied as their TeX source;
MathJax 3 and MathML formulas are written out on one line. Read-only code viewers
(CodeMirror, Ace, Monaco) copy the line under the mouse, and the shortcut copies
their whole selection. Values of
password, code, and card fields never enter the history, and nothing copied in
an Incognito window is stored.

All history and analytics remain in the local Chrome profile. Preferences use
Chrome's settings sync when available. The extension has no project-operated
server, account, advertising, telemetry, cloud history, or companion app.

## Vietnamese description

Copy Text Without Selecting là extension Chrome MV3 miễn phí, giúp copy nội
dung trên trang web bằng phím bổ trợ và một cú click mà không cần kéo chọn văn
bản. Extension hỗ trợ lịch sử local, phím tắt, loại trừ website, copy link dạng
Markdown/văn bản/URL (tự bỏ tham số theo dõi), bảng dạng TSV và các thao tác nhanh cho JSON, SQL, JWT, timestamp,
Base64 và chuyển đổi chữ hoa/thường. Có thể xuất và nhập bản sao lưu
cài đặt cùng lịch sử copy.
Chế độ gom nối nhiều lần copy thành một, nhấp đúp kèm phím copy để lấy link
tới đúng đoạn chữ, và popup có công tắc mở khoá copy cho trang chặn bôi đen.
Icon trên thanh công cụ đếm số mục đang gom, link tới đoạn chữ lặp lại mở đúng
chỗ đã nhấp, và trang Options liệt kê các trang đã mở khoá.
Chữ được copy đúng như cách trang hiển thị, giữ dòng, số thứ tự và cột bảng.
Lăn chuột xuống khi giữ phím copy để lấy đúng một ô bảng hoặc một mục danh sách,
công thức KaTeX và MathJax 4 được copy dạng TeX, còn MathJax 3 và MathML được viết
thành một dòng. Khung xem code chỉ đọc (CodeMirror, Ace, Monaco) copy được dòng dưới
con trỏ, còn phím tắt copy trọn phần đang bôi đen. Giá trị ô mật khẩu, mã xác nhận và thẻ
không vào lịch sử; copy trong cửa sổ ẩn danh cũng không được lưu.

Lịch sử và thống kê chỉ nằm trong Chrome profile hiện tại. Cài đặt có thể được
Chrome Sync đồng bộ nếu người dùng bật tính năng này. Dự án không có server,
tài khoản, quảng cáo, telemetry, cloud history hoặc companion app.

## Distribution notice

- Price: free.
- Distribution: GitHub Releases as a Chrome unpacked-extension zip.
- Update model: manual in-place replacement and Reload from `chrome://extensions`.
- Support: GitHub Issues.
- Privacy: see `PRIVACY.md`.
- License: MIT; see `LICENSE.txt`.

---
title: glendy 1.0: glendy đã có mặt
summary: glendy đã ra mắt: dùng trợ lý ai của riêng bạn, trình chỉnh sửa carousel tự do, lên lịch đăng lên instagram và facebook, và mã nguồn bạn có thể tự chạy.
sourceHash: 17a0cde6d4e6
---
glendy đã chính thức ra mắt. đây là studio carousel dành cho những nhà sáng tạo muốn biến ý tưởng, video và ảnh thô thành những bài đăng khiến người ta phải dừng lướt, mà không mất hai tiếng ngồi nhích từng ô chữ. mọi thứ hoạt động thế này:

![Trình chỉnh sửa carousel, với cả năm slide nằm trong dải Carousel hoàn chỉnh phía trên khung vẽ gồm nhiều khung](/site/changelog/v1-0/editor.webp =1600x1283)

- **dùng trợ lý ai của riêng bạn (mcp):** kết nối claude, chatgpt, cursor hay bất kỳ trợ lý nào bạn đang dùng. trợ lý của bạn có thể tạo carousel từ đầu, chỉnh slide trực tiếp trên bảng ngay trước mắt bạn, quản lý các phong cách riêng của bạn và lên lịch bài đăng. còn khi bạn chuyển đổi một video, glendy giao thẳng video đó cho trợ lý của bạn để biến thành carousel.

![Trang MCP, với các bước thiết lập cho Claude, ChatGPT, Claude Code, Codex CLI và các ứng dụng cài thủ công](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **trình chỉnh sửa carousel tự do đúng nghĩa:** tạo bao nhiêu slide tùy thích (không giới hạn 20 slide) với đường gióng thông minh, chọn nhiều mục, sao chép/dán giữa các slide, "thêm vào mọi slide", bố cục slide (hook, danh sách, trích dẫn, kêu gọi hành động), phông chữ tùy chỉnh, hình khối và chỉnh ảnh. nhân bản bất kỳ carousel nào sang `4:5`, `1:1` hoặc `9:16`, hoặc lấy khung thẳng từ một carousel khác của cùng thương hiệu.
- **bộ thương hiệu, phong cách và tệp tải lên:** lưu màu sắc và phông chữ thương hiệu một lần để chúng luôn đứng đầu trong trình chỉnh sửa, biến bất kỳ carousel nào bạn ưng ý thành phong cách dùng lại được, và giữ mọi ảnh trong tệp tải lên để tìm là thấy, bắt đầu carousel mới chỉ với hai cú nhấp.
- **xem trước trên bảng tin với vùng an toàn:** xem carousel hoàn chỉnh của bạn thực sự trông thế nào trên bảng tin, kèm cả vùng an toàn, trước khi bạn nhấn đăng, để không có gì quan trọng bị chú thích hay nút bấm che mất.

![Bản xem trước bảng tin, hiển thị một slide trên điện thoại như bài đăng Instagram với vùng an toàn đang bật](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **đăng và lên lịch tự động:** đăng lên instagram và facebook ngay từ glendy, lên lịch trước từ trình soạn bài hoặc lịch nội dung (hoặc để trợ lý dời lịch và lên lịch bài đăng giúp bạn), và giữ trang `/posts` luôn mới nhờ tự động đồng bộ 3 lần/ngày cùng nút làm mới khi bạn cần.

![Lịch nội dung tháng 12, với các bài đăng Instagram và Facebook đã đăng và đã lên lịch](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **giá đơn giản cho trợ lý:** bắt đầu với 100 lượt gọi mcp miễn phí mỗi tuần, dùng chung cho các thương hiệu chưa đăng ký gói, hoặc chuyển một thương hiệu sang gói $20/tháng để có 1.000.000 lượt gọi khi trợ lý của bạn chạy không ngừng nghỉ.
- **đọc mã nguồn, tự chạy lấy:** mã nguồn của glendy được công khai trên github theo giấy phép MITNC-1.0, nên bạn có thể xem chính xác cách nó hoạt động và chạy trên tài khoản cloudflare của riêng mình. `SELF_HOSTING.md` dẫn bạn đi từ lúc clone đến khi triển khai xong, kèm một phần bạn có thể giao thẳng cho trợ lý lập trình của mình.

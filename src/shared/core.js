var DEFAULT_SETTINGS = {
        metaKey: "Alt",
        excludedDomains: [],
        previewEnabled: true,
        avoidEditable: true,
        toastDurationMs: 1400,
        uiLanguage: "auto",
        copyHistoryLimit: 20,
        keyboardShortcutEnabled: true,
        linkCopyFormat: "markdown",
        cleanLinkTracking: true,
        unlockCopyDomains: []
    };
    var VI_RUNTIME_OVERRIDES = {
        meta_key_help: "Giữ phím copy rồi click để copy nhanh nội dung trên trang."
    };

    var DEFAULT_ANALYTICS = {
        totals: {
            totalActions: 0,
            copied: 0,
            nativeCopies: 0,
            selectionCopies: 0,
            shortcuts: 0,
            historyReplayCopy: 0,
            historyPinnedCount: 0,
            historyReplayCount: 0,
            excludedBlocked: 0,
            editableSkipped: 0
        },
        toastCounts: { copied: 0, status: 0 },
        domainStats: {},
        lastUpdatedAt: 0
    };

    var SUPPORTED_META_KEYS = ["Alt", "Ctrl", "Shift", "AltCtrl", "CtrlShift", "ShiftAlt", "CtrlShiftAlt"];
    var SUPPORTED_UI_LANGUAGES = ["auto", "en", "vi"];
    var SUPPORTED_LINK_COPY_FORMATS = ["markdown", "text", "url"];
    var SUPPORTED_HISTORY_TARGET_KINDS = ["action", "code", "control", "image", "link", "list", "scope", "selection", "table", "text"];
    var SMART_FORMATS = ["plain", "json", "sql", "jwt", "timestamp", "date", "base64"];
    var DEFAULT_COPY_HISTORY_LIMIT = 20;
    var MAX_COPY_HISTORY_LIMIT = 9999;
    var SQL_START_WORDS = ["select", "insert", "update", "delete", "with", "create", "alter", "drop"];
    var SQL_KEYWORDS = ["SELECT", "FROM", "WHERE", "AND", "OR", "JOIN", "INNER", "LEFT", "RIGHT", "OUTER", "ON", "GROUP", "BY", "ORDER", "HAVING", "LIMIT", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "AS", "DISTINCT", "NULL", "NOT", "IN", "LIKE", "BETWEEN", "UNION", "ALL"];
    var SQL_CLAUSES = ["GROUP BY", "ORDER BY", "LEFT JOIN", "RIGHT JOIN", "INNER JOIN", "FROM", "WHERE", "HAVING", "LIMIT", "JOIN", "UNION"];
    var VI_MESSAGES = {
        save_status_saved: "Đã lưu",
        settings_eyebrow: "Thiết lập",
        settings_title: "Copy text with Alt-Click",
        settings_intro: "Cấu hình thao tác copy, khung xem trước, chế độ an toàn và lịch sử trên các website.",
        tab_general: "Chung", tab_sites: "Website", tab_feedback: "Phản hồi", tab_language: "Ngôn ngữ", tab_history: "Lịch sử",
        general_section_title: "Điều khiển chung", sites_section_title: "Domain loại trừ",
        meta_key_label: "Phím copy", meta_key_help: "Giữ phím copy rồi click để copy nhanh nội dung trên trang.",
        preview_enabled_label: "Xem trước khi rê chuột", preview_enabled_help: "Giữ phím copy để xem trước. Cuộn khi khung đang hiển thị để mở rộng hoặc thu hẹp vùng copy.",
        scope_cell: "Ô", scope_item: "Mục", scope_sentence: "Câu", scope_paragraph: "Đoạn", scope_container: "Vùng chứa",
        target_type_action: "Thao tác", target_type_link: "Liên kết", target_type_table: "Bảng", target_type_code: "Mã", target_type_list: "Danh sách",
        target_type_image: "Hình ảnh", target_type_control: "Điều khiển", target_type_selection: "Vùng chọn", target_type_text: "Văn bản",
        link_copy_format_label: "Định dạng khi copy liên kết", link_copy_format_help: "Chọn Markdown, chỉ nhãn hiển thị hoặc URL đầy đủ khi copy liên kết.",
        link_copy_format_markdown: "Markdown", link_copy_format_text: "Chỉ văn bản", link_copy_format_url: "Chỉ URL",
        copy_format_markdown: "Markdown", copy_format_text: "Văn bản", copy_format_url: "URL",
        avoid_editable_label: "Bỏ qua vùng soạn thảo", avoid_editable_help: "Tránh kích hoạt copy trong editor contenteditable và vùng nhập liệu nâng cao.",
        keyboard_shortcut_enabled_label: "Chế độ phím tắt", keyboard_shortcut_enabled_help: "Cho phép dùng phím tắt để copy phần đang bôi đen, phần tử đang focus hoặc phần tử dưới chuột mà không cần click.",
        keyboard_shortcut_hint: "Bạn có thể đổi phím tắt trong chrome://extensions/shortcuts.",
        excluded_domains_add_label: "Thêm domain", excluded_domains_add_placeholder: "vi-du.com", excluded_domains_empty: "Chưa có domain nào bị loại trừ.",
        unlocked_domains_title: "Trang đã mở khoá copy", unlocked_domains_help: "Các trang đang bật mở khoá copy. Bật từ popup khi đang ở trang đó.", unlocked_domains_empty: "Chưa mở khoá trang nào.",
        excluded_domains_import_label: "Dán nhiều domain", excluded_domains_import_help: "Dán mỗi domain trên một dòng rồi bấm Áp dụng.",
        excluded_domains_help: "Các domain bị loại trừ sẽ tắt cả khung xem trước và hành động copy.",
        add_domain_button: "Thêm domain", apply_bulk_button: "Áp dụng danh sách", domain_remove_button: "Xóa",
        feedback_title: "Hiển thị phản hồi", toast_duration_label: "Thời lượng phản hồi", toast_duration_help: "Tùy chỉnh thời gian hiển thị hiệu ứng copy nổi.", toast_duration_unit: "ms",
        language_title: "Ngôn ngữ", ui_language_label: "Ngôn ngữ extension", ui_language_help: "Auto dùng ngôn ngữ trình duyệt. Có thể ép sang English hoặc Tiếng Việt.",
        ui_language_auto: "Tự động", ui_language_en: "English", ui_language_vi: "Tiếng Việt",
        history_title: "Lịch sử copy", copy_history_limit_label: "Số mục lịch sử lưu lại", copy_history_limit_help: "Số mục copy gần đây sẽ được giữ trong bộ nhớ cục bộ.",
        copy_history_empty: "Chưa có mục copy nào.", copy_history_recopied: "Đã copy lại từ lịch sử", copy_history_appended: "Đã copy mục trong lịch sử", copy_history_cleared: "Đã xóa lịch sử",
        copy_history_source_click: "Click từ extension", copy_history_source_shortcut: "Phím tắt extension", copy_history_source_history: "Copy lại từ lịch sử", copy_history_source_native: "Copy mặc định",
        history_copy_button: "Copy lại", history_append_button: "Copy thông minh", history_delete_button: "Xóa", history_expand_button: "Xem đầy đủ", history_collapse_button: "Ẩn bớt",
        history_pin_button: "Ghim", history_unpin_button: "Bỏ ghim", history_bulk_select_button: "Chọn nhiều mục", history_bulk_cancel_button: "Hủy chọn",
        history_bulk_delete_button: "Xóa mục đã chọn", history_bulk_copy_button: "Copy mục đã chọn", history_bulk_append_button: "Copy gộp mục đã chọn",
        history_search_label: "Tìm trong lịch sử", history_search_placeholder: "Tìm theo nội dung hoặc hostname",
        history_filter_source_label: "Nguồn", history_filter_domain_label: "Domain", history_filter_all: "Tất cả",
        history_filter_click: "Click từ extension", history_filter_shortcut: "Phím tắt extension", history_filter_history: "Copy lại từ lịch sử", history_filter_native: "Copy mặc định",
        history_filter_pinned_label: "Chỉ hiện mục ghim",
        smart_prettyJson: "Định dạng", smart_minifyJson: "Rút gọn", smart_formatSql: "Định dạng SQL", smart_minifySql: "Rút gọn", smart_decodeJwt: "Giải mã JWT (chưa xác minh)",
        smart_timestampToDate: "Đổi ra ngày", smart_dateToTimestamp: "Đổi ra epoch", smart_base64Decode: "Giải mã b64", history_group_other: "Khác",
        history_group_label: "Nhóm theo", history_group_none: "Không nhóm", history_group_domain: "Domain", history_group_source: "Nguồn", history_group_date: "Ngày",
        history_sort_label: "Sắp xếp", history_sort_newest: "Mới nhất", history_sort_oldest: "Cũ nhất", history_sort_replayed: "Copy lại nhiều nhất", history_sort_pinned: "Ưu tiên ghim",
        history_recency_now: "Vừa xong", history_recency_minutes: "{n} phút trước", history_recency_hours: "{n} giờ trước", history_recency_days: "{n} ngày trước",
        history_group_today: "Hôm nay", history_group_yesterday: "Hôm qua",
        save_status_failed: "Chưa lưu được. Danh sách domain quá dài có thể vượt giới hạn đồng bộ của Chrome.", domain_invalid: "Chưa lưu. Domain không hợp lệ: {value}",
        history_bulk_toggle_button: "Chọn nhiều mục", clear_history_button: "Xóa lịch sử", clear_confirm: "Bấm lần nữa để xóa hết", history_limit_confirm: "Lưu và xóa {n} mục cũ nhất", popup_history_onboarding: "Giữ {key} rồi click vào chữ bất kỳ để copy.", history_no_results: "Không có mục lịch sử phù hợp.",
        analytics_title: "Thống kê trên máy này", analytics_total_actions: "Tổng hành động", analytics_native_actions: "Lượt copy mặc định",
        analytics_selection_actions: "Lượt copy vùng chọn", analytics_shortcut_actions: "Lượt dùng phím tắt", analytics_blocked_actions: "Lượt bị chặn", analytics_toast_events: "Lượt toast hiển thị",
        analytics_top_domains: "Domain dùng nhiều nhất", analytics_empty_domains: "Chưa có hoạt động domain nào.", analytics_reset_done: "Đã xóa analytics", reset_analytics_button: "Xóa thống kê",
        how_to_title: "Cách dùng", how_to_click: "{key} + click để copy phần nằm trong khung.",
        how_to_scroll: "Cuộn khi khung đang hiện để lấy nhiều hoặc ít hơn, ví dụ cả đoạn hoặc chỉ một ô bảng.",
        how_to_double_click: "{key} + click đúp để copy link mở trang ngay tại đoạn chữ đó.",
        how_to_shortcut: "{shortcut} để copy phần đang bôi đen, phần tử đang focus hoặc phần tử dưới chuột.",
        how_to_collect: "{shortcut} để bật hoặc tắt chế độ gom: các lần copy được nối lại với nhau.",
        how_to_shortcut_unset: "Chưa đặt phím tắt để copy phần đang bôi đen, phần tử đang focus hoặc phần tử dưới chuột. Đặt tại chrome://extensions/shortcuts.",
        how_to_collect_unset: "Chưa đặt phím tắt cho chế độ gom, tức là nối các lần copy lại với nhau. Đặt tại chrome://extensions/shortcuts.",
        version_link: "Phiên bản {version} · Xem bản mới nhất",
        history_replay_count: "Copy lại ×{n}", badge_long_text: "{n} nghìn ký tự",
        history_deleted: "Đã xóa mục lịch sử", history_selection_cleared: "Đã bỏ chọn", history_bulk_done: "Đã hoàn thành thao tác hàng loạt",
        popup_title: "Copy text with Alt-Click",
        popup_site_label: "Website hiện tại", popup_modifier_label: "Phím copy", popup_preview_label: "Xem trước khi rê chuột", popup_preview_hint: "Giữ phím copy để xem trước; cuộn để đổi phạm vi.",
        popup_safe_label: "Bỏ qua vùng soạn thảo", popup_safe_hint: "Tránh copy trong contenteditable và rich text editor.", popup_duration_label: "Thời lượng phản hồi",
        popup_site_active: "Đang bật", popup_site_excluded: "Đã loại trừ", popup_site_unsupported: "Không hỗ trợ", popup_site_unknown: "Trang này không thể chạy script",
        popup_toggle_include: "Cho phép website này", popup_toggle_exclude: "Loại trừ website này", popup_history_title: "Lịch sử gần đây", popup_history_empty: "Chưa có mục copy gần đây.",
        clear_history: "Xóa lịch sử", open_options: "Mở cài đặt đầy đủ",
        clean_link_tracking_label: "Làm sạch link", clean_link_tracking_help: "Bỏ các tham số theo dõi như utm_source, fbclid khỏi link được copy.",
        backup_title: "Sao lưu", backup_help: "Lưu cài đặt và lịch sử copy ra file, ví dụ trước khi cài lại extension.",
        backup_export_button: "Xuất bản sao lưu", backup_import_button: "Nhập bản sao lưu", backup_exported: "Đã xuất bản sao lưu",
        backup_imported: "Đã nhập bản sao lưu", backup_invalid: "File này không phải bản sao lưu hợp lệ.",
        backup_import_confirm: "Nhập sẽ thay cài đặt hiện tại (số mục lịch sử được lưu sẽ tăng nếu cần) và thêm các mục lịch sử chưa có. Tiếp tục?",
        toast_copy_failed: "Copy thất bại", toast_fragment_link: "Link tới đoạn chữ này", toast_fragment_unavailable: "Không có chữ hiển thị để tạo link", toast_collected: "Đã gom {n}",
        toast_not_saved: "Không lưu vào lịch sử", toast_nothing_to_copy: "Không có gì để copy ở đây",
        collect_mode_on: "Bật chế độ gom: các lần copy được nối lại", collect_mode_off: "Tắt chế độ gom ({n})",
        popup_unlock_label: "Mở khoá copy trên trang này", popup_unlock_hint: "Cho bôi đen, chuột phải và Ctrl+C ở trang chặn copy.", backup_export_failed: "Xuất bản sao lưu thất bại", backup_import_failed: "Nhập bản sao lưu thất bại",
        popup_more_label: "Thiết lập khác", popup_view_all_history: "Xem toàn bộ lịch sử", history_transform_button: "Biến đổi",
        toast_copied: "Đã copy!", toast_count_row: "1 dòng", toast_count_rows: "{n} dòng", toast_count_line: "1 dòng", toast_count_lines: "{n} dòng",
        toast_count_item: "1 mục", toast_count_items: "{n} mục", toast_count_word: "1 từ", toast_count_words: "{n} từ",
        toast_appended: "Đã copy!", toast_append_fallback: "Đã copy thay thế",
        shortcut_unavailable: "Không có phần tử hover/focus nào để copy.", unsupported_surface_status: "Đã bỏ qua vùng đang chỉnh sửa"
    };

    function normalizeDomain(value) {
        var trimmed = String(value || "").trim().toLowerCase();
        if (!trimmed) return "";
        var normalized = trimmed.replace(/^\*\./, "").replace(/^\.+/, "");
        try {
            var candidate = normalized.includes("://") ? normalized : "https://" + normalized;
            normalized = new URL(candidate).hostname.toLowerCase();
        } catch (error) {
            return "";
        }
        normalized = normalized.replace(/^\*\./, "").replace(/\.$/, "");
        if (!normalized || normalized.length > 253 || normalized.includes("*")) return "";
        if (normalized.startsWith("[") && normalized.endsWith("]")) return normalized;
        if (!normalized.split(".").every(function (label) {
            return !!label && label.length <= 63 && /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/.test(label);
        })) return "";
        return normalized;
    }

    function splitDomainList(input) {
        return Array.isArray(input) ? input : String(input || "").split(/[\r\n,]+/);
    }

    function normalizeExcludedDomains(input) {
        var seen = new Set();
        return splitDomainList(input).map(normalizeDomain).filter(function (domain) {
            if (!domain || seen.has(domain)) return false;
            seen.add(domain);
            return true;
        });
    }

    function normalizeMetaKey(value) { return SUPPORTED_META_KEYS.includes(value) ? value : DEFAULT_SETTINGS.metaKey; }
    function normalizeToastDuration(value) {
        var duration = Number(value);
        return Number.isFinite(duration) ? Math.min(8000, Math.max(300, Math.round(duration))) : DEFAULT_SETTINGS.toastDurationMs;
    }
    function normalizeUiLanguage(value) { return SUPPORTED_UI_LANGUAGES.includes(value) ? value : DEFAULT_SETTINGS.uiLanguage; }
    function normalizeLinkCopyFormat(value) { return SUPPORTED_LINK_COPY_FORMATS.includes(value) ? value : DEFAULT_SETTINGS.linkCopyFormat; }
    function normalizeCopyHistoryLimit(value) {
        // Number("") and Number(null) are 0, which would mean "history off": blank input falls back to the default.
        if (value === null || (typeof value === "string" && !value.trim())) return DEFAULT_COPY_HISTORY_LIMIT;
        var limit = Number(value);
        return Number.isFinite(limit) ? Math.min(MAX_COPY_HISTORY_LIMIT, Math.max(0, Math.round(limit))) : DEFAULT_COPY_HISTORY_LIMIT;
    }

    function mergeSettings(rawSettings) {
        var input = rawSettings || {};
        return {
            metaKey: normalizeMetaKey(input.metaKey),
            excludedDomains: normalizeExcludedDomains(input.excludedDomains),
            previewEnabled: input.previewEnabled !== false,
            avoidEditable: input.avoidEditable !== false,
            toastDurationMs: normalizeToastDuration(input.toastDurationMs),
            uiLanguage: normalizeUiLanguage(input.uiLanguage),
            copyHistoryLimit: normalizeCopyHistoryLimit(input.copyHistoryLimit),
            keyboardShortcutEnabled: input.keyboardShortcutEnabled !== false,
            linkCopyFormat: normalizeLinkCopyFormat(input.linkCopyFormat),
            cleanLinkTracking: input.cleanLinkTracking !== false,
            unlockCopyDomains: normalizeExcludedDomains(input.unlockCopyDomains)
        };
    }

    // Click-tracking parameters that never change which page a link opens.
    var TRACKING_PARAMS = [
        "fbclid", "gclid", "dclid", "gbraid", "wbraid", "gad_source", "msclkid", "yclid", "twclid", "ttclid",
        "igshid", "igsh", "mc_cid", "mc_eid", "_hsenc", "_hsmi", "mkt_tok", "li_fat_id", "srsltid",
        "oly_anon_id", "oly_enc_id", "vero_id", "rb_clickid", "_gl"
    ];
    var HOST_TRACKING_PARAMS = [
        { hosts: ["youtube.com", "youtu.be", "spotify.com"], params: ["si", "feature", "pp"] },
        { hosts: ["twitter.com", "x.com"], params: ["ref_src", "ref_url", "s", "t"] }
    ];

    function isTrackingParam(name, hostname) {
        var key = String(name || "").toLowerCase();
        if (key.indexOf("utm_") === 0 || TRACKING_PARAMS.indexOf(key) !== -1) return true;
        var host = String(hostname || "").toLowerCase();
        return HOST_TRACKING_PARAMS.some(function (rule) {
            return rule.params.indexOf(key) !== -1 && rule.hosts.some(function (domain) {
                return host === domain || host.endsWith("." + domain);
            });
        });
    }

    function decodeParamName(segment) {
        var name = segment.split("=")[0].replace(/\+/g, " ");
        try {
            return decodeURIComponent(name);
        } catch (error) {
            return name;
        }
    }

    // Removes tracking pairs but keeps every other query byte exactly as written.
    function stripTrackingParams(href) {
        var original = String(href || "");
        var url;
        try {
            url = new URL(original);
        } catch (error) {
            return original;
        }
        if (url.protocol !== "http:" && url.protocol !== "https:" || !url.search) return original;
        var segments = url.search.slice(1).split("&");
        var kept = segments.filter(function (segment) {
            return !segment || !isTrackingParam(decodeParamName(segment), url.hostname);
        });
        if (kept.length === segments.length) return original;
        var query = kept.filter(Boolean).join("&");
        return url.origin + url.pathname + (query ? "?" + query : "") + url.hash;
    }

    // Encodes a text fragment term; "-" and "," are directive syntax, so they must be escaped too.
    function encodeTextFragmentTerm(value) {
        return encodeURIComponent(value).replace(/-/g, "%2D");
    }

    function isCutByCharacters(text) {
        return text.split(" ").length < 3 && text.length > 30;
    }

    function takeEdgeTerm(text, fromStart) {
        var words = text.split(" ");
        if (!isCutByCharacters(text)) {
            return (fromStart ? words.slice(0, 5) : words.slice(-5)).join(" ");
        }
        // shortcut: long text with few spaces (e.g. CJK) is cut by code points, which may miss a word boundary.
        var chars = Array.from(text);
        return (fromStart ? chars.slice(0, 30) : chars.slice(-30)).join("");
    }

    // Link that makes Chrome scroll to and highlight the text: https://wicg.github.io/scroll-to-text-fragment/
    // A term must stay inside one block element, so the text comes as one string per visible block, in page order.
    // context.prefix / context.suffix tell apart text that appears more than once on the page.
    function buildTextFragmentUrl(href, blocks, context) {
        var parts = (Array.isArray(blocks) ? blocks : [blocks]).map(function (block) {
            return String(block || "").replace(/\s+/g, " ").trim();
        }).filter(Boolean);
        if (!parts.length) return "";
        var directive;
        if (parts.length === 1 && parts[0].length <= 80) {
            directive = encodeTextFragmentTerm(parts[0]);
            var prefix = context && String(context.prefix || "").replace(/\s+/g, " ").trim();
            var suffix = context && String(context.suffix || "").replace(/\s+/g, " ").trim();
            // Context cut mid-word would make the whole link miss, so it is left out instead.
            if (prefix && !isCutByCharacters(prefix)) directive = encodeTextFragmentTerm(takeEdgeTerm(prefix, false)) + "-," + directive;
            if (suffix && !isCutByCharacters(suffix)) directive = directive + ",-" + encodeTextFragmentTerm(takeEdgeTerm(suffix, true));
        } else {
            directive = encodeTextFragmentTerm(takeEdgeTerm(parts[0], true)) + "," + encodeTextFragmentTerm(takeEdgeTerm(parts[parts.length - 1], false));
        }
        var base = String(href || "").split("#:~:")[0].split(":~:")[0];
        return base + (base.indexOf("#") === -1 ? "#" : "") + ":~:text=" + directive;
    }

    function isExcludedHost(hostname, excludedDomains) {
        var normalizedHost = normalizeDomain(hostname);
        return normalizeExcludedDomains(excludedDomains).some(function (domain) {
            return normalizedHost === domain || normalizedHost.endsWith("." + domain);
        });
    }

    function removeCoveringDomains(domains, hostname) {
        return normalizeExcludedDomains(domains).filter(function (domain) { return !isExcludedHost(hostname, [domain]); });
    }

    function buildExcludeMatches(excludedDomains) {
        var patterns = new Set();
        normalizeExcludedDomains(excludedDomains).forEach(function (domain) {
            patterns.add("*://" + domain + "/*");
            if (!domain.startsWith("[")) patterns.add("*://*." + domain + "/*");
        });
        return Array.from(patterns);
    }

    function getCopyMode(metaKey, event) {
        var normalizedMetaKey = normalizeMetaKey(metaKey);
        if (!isPrimaryModifierPressed(normalizedMetaKey, event)) return null;
        return "copy";
    }

    function isPrimaryModifierPressed(metaKey, event) {
        switch (normalizeMetaKey(metaKey)) {
            case "Alt": return !!event.altKey;
            case "Ctrl": return !!event.ctrlKey;
            case "Shift": return !!event.shiftKey;
            case "AltCtrl": return !!event.altKey && !!event.ctrlKey;
            case "CtrlShift": return !!event.ctrlKey && !!event.shiftKey;
            case "ShiftAlt": return !!event.shiftKey && !!event.altKey;
            case "CtrlShiftAlt": return !!event.ctrlKey && !!event.shiftKey && !!event.altKey;
            default: return false;
        }
    }

    function isModifierKeyEvent(event) {
        return event.key === "Alt" || event.key === "Control" || event.key === "Shift";
    }

    function isEditableSurface(element) {
        if (!element || typeof element.closest !== "function") return false;
        var tagName = String(element.nodeName || "").toUpperCase();
        if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") return false;
        // Editors are let through only where their own DOM says read-only. Monaco keeps a read-only <textarea> beside its
        // EditContext even while editable, and without EditContext it sets aria-autocomplete only when the editor is created.
        return !!element.closest(["[contenteditable]:not([contenteditable='false'])","[role='textbox']:not(.cm-content[contenteditable='false'], .native-edit-context[aria-autocomplete='none'])",
            // CodeMirror 5 gives code that it only highlights the class of its editors.
            ".CodeMirror:has(.CodeMirror-lines):not(:has(> div:first-child > textarea[readonly])):not(:has(.CodeMirror-code[contenteditable='false']))",
            ".cm-editor:not(:has(.cm-content[contenteditable='false']))", ".ProseMirror",
            ".monaco-editor:not(:has(> .overflow-guard > .native-edit-context[aria-autocomplete='none'], > .overflow-guard > textarea.inputarea[aria-autocomplete='none']))",
            ".ace_editor:not(:has(> textarea.ace_text-input[readonly]))"].join(","));
    }

    function toggleDomain(excludedDomains, domain) {
        var normalizedDomains = normalizeExcludedDomains(excludedDomains);
        var normalizedDomain = normalizeDomain(domain);
        if (!normalizedDomain) return normalizedDomains;
        if (normalizedDomains.includes(normalizedDomain)) {
            return normalizedDomains.filter(function (item) { return item !== normalizedDomain; });
        }
        return normalizedDomains.concat(normalizedDomain).sort();
    }

    function getHostnameFromUrl(url) {
        try {
            var parsed = new URL(url);
            // The extension runs on web pages only; its own pages also have a "hostname", the extension ID.
            return /^https?:$/.test(parsed.protocol) ? parsed.hostname.toLowerCase() : "";
        } catch (error) { return ""; }
    }

    function getTextSnippet(text, maxLength) {
        var collapsed = String(text || "").replace(/\s+/g, " ").trim();
        var limit = Number.isFinite(Number(maxLength)) ? Math.max(4, Math.round(Number(maxLength))) : 80;
        if (!collapsed) return "(empty)";
        return collapsed.length > limit ? collapsed.slice(0, limit - 3) + "..." : collapsed;
    }

    function detectSmartFormat(text) {
        var trimmed = String(text || "").trim();
        var lower = trimmed.toLowerCase();
        var firstCharacter = trimmed.charAt(0);
        if (!trimmed) return "plain";
        if (isJwtText(trimmed)) return "jwt";
        if (detectTimestamp(trimmed).ok) return "timestamp";
        if (isDateLikeText(trimmed)) return "date";
        if ((firstCharacter === "{" || firstCharacter === "[") && isValidJson(trimmed)) return "json";
        if (SQL_START_WORDS.some(function (keyword) {
            return lower === keyword || lower.startsWith(keyword + " ");
        })) return "sql";
        if (looksBase64(trimmed)) return "base64";
        return "plain";
    }

    function normalizeSmartFormat(format) {
        return SMART_FORMATS.includes(format) ? format : "plain";
    }

    function isValidJson(text) {
        try {
            JSON.parse(text);
            return true;
        } catch (error) {
            return false;
        }
    }

    function prettyJson(text) {
        try {
            return JSON.stringify(JSON.parse(String(text || "")), null, 2);
        } catch (error) {
            return String(text || "");
        }
    }

    function minifyJson(text) {
        try {
            return JSON.stringify(JSON.parse(String(text || "")));
        } catch (error) {
            return String(text || "");
        }
    }

    function formatSql(text) {
        return transformSqlCode(String(text || ""), function (segment) {
            var formatted = collapseSqlCodeSegment(segment);
            formatted = replaceWordPrefixInsensitive(formatted, "select", "SELECT");
            formatted = replaceWordPrefixInsensitive(formatted, "insert", "INSERT");
            formatted = replaceWordPrefixInsensitive(formatted, "update", "UPDATE");
            formatted = replaceWordPrefixInsensitive(formatted, "delete", "DELETE");
            formatted = replaceWordPrefixInsensitive(formatted, "with", "WITH");
            formatted = replacePhrasePrefixInsensitive(formatted, "group by", "GROUP BY");
            formatted = replacePhrasePrefixInsensitive(formatted, "order by", "ORDER BY");
            formatted = replacePhrasePrefixInsensitive(formatted, "left join", "LEFT JOIN");
            formatted = replacePhrasePrefixInsensitive(formatted, "right join", "RIGHT JOIN");
            formatted = replacePhrasePrefixInsensitive(formatted, "inner join", "INNER JOIN");
            formatted = replaceWordPrefixInsensitive(formatted, "from", "FROM");
            formatted = replaceWordPrefixInsensitive(formatted, "where", "WHERE");
            formatted = replaceWordPrefixInsensitive(formatted, "having", "HAVING");
            formatted = replaceWordPrefixInsensitive(formatted, "limit", "LIMIT");
            formatted = replaceWordPrefixInsensitive(formatted, "join", "JOIN");
            formatted = replaceWordPrefixInsensitive(formatted, "values", "VALUES");
            formatted = replaceWordPrefixInsensitive(formatted, "set", "SET");
        SQL_KEYWORDS.forEach(function (keyword) {
            formatted = formatted.replace(new RegExp("\\b" + keyword + "\\b", "gi"), keyword);
        });
        SQL_CLAUSES.forEach(function (clause) {
            formatted = formatted.replace(new RegExp("\\s+" + clause.replace(/\s+/g, "\\s+"), "g"), "\n" + clause);
        });
            return formatted;
        }).trim();
    }

    function minifySql(text) {
        return transformSqlCode(String(text || ""), collapseSqlCodeSegment).trim();
    }

    function collapseSpaces(text) {
        return String(text || "").replace(/\s+/g, " ").trim();
    }

    function isJwtText(text) {
        var parts = String(text || "").trim().split(".");
        if (parts.length !== 3 || !parts[0].startsWith("eyJ")) return false;
        try {
            return isValidJson(decodeBase64Url(parts[0])) && isValidJson(decodeBase64Url(parts[1]));
        } catch (error) {
            return false;
        }
    }

    function decodeJwt(text) {
        var parts = String(text || "").trim().split(".");
        if (parts.length !== 3) return "";
        try {
            var header = prettyJson(decodeBase64Url(parts[0]));
            var payload = prettyJson(decodeBase64Url(parts[1]));
            return "HEADER\n" + header + "\n\nPAYLOAD\n" + payload;
        } catch (error) {
            return String(text || "");
        }
    }

    function decodeBase64Url(value) {
        var normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
        while (normalized.length % 4) normalized += "=";
        return decodeBase64(normalized);
    }

    function encodeBase64(text) {
        if (typeof Buffer !== "undefined") {
            return Buffer.from(String(text || ""), "utf8").toString("base64");
        }
        if (typeof btoa === "function") {
            return btoa(unescape(encodeURIComponent(String(text || ""))));
        }
        return String(text || "");
    }

    function decodeBase64(text) {
        if (typeof Buffer !== "undefined") {
            return Buffer.from(String(text || ""), "base64").toString("utf8");
        }
        if (typeof atob === "function") {
            return decodeURIComponent(escape(atob(String(text || ""))));
        }
        return String(text || "");
    }

    function safeDecodeBase64(text) {
        try {
            return looksBase64(text) ? decodeBase64(text) : String(text || "");
        } catch (error) {
            return String(text || "");
        }
    }

    function looksBase64(text) {
        var trimmed = String(text || "").trim();
        if (trimmed.length < 12 || trimmed.length % 4 !== 0 || /[\s]/.test(trimmed)) return false;
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return false;
        try {
            var decoded = decodeBase64(trimmed);
            if (!decoded || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(decoded)) return false;
            return encodeBase64(decoded) === trimmed;
        } catch (error) {
            return false;
        }
    }

    function transformSqlCode(text, transform) {
        var output = "";
        var code = "";
        function flushCode() {
            if (!code) return;
            output += transform(code);
            code = "";
        }
        for (var index = 0; index < text.length;) {
            if (text.slice(index, index + 2) === "--") {
                flushCode();
                var lineEnd = text.indexOf("\n", index);
                if (lineEnd < 0) {
                    output += text.slice(index);
                    break;
                }
                output += text.slice(index, lineEnd + 1);
                index = lineEnd + 1;
                continue;
            }
            if (text.slice(index, index + 2) === "/*") {
                flushCode();
                var blockEnd = text.indexOf("*/", index + 2);
                if (blockEnd < 0) {
                    output += text.slice(index);
                    break;
                }
                output += text.slice(index, blockEnd + 2);
                index = blockEnd + 2;
                continue;
            }
            if (text[index] === "'" || text[index] === "\"") {
                flushCode();
                var quote = text[index];
                var start = index++;
                while (index < text.length) {
                    if (text[index] === quote) {
                        if (text[index + 1] === quote) {
                            index += 2;
                            continue;
                        }
                        index++;
                        break;
                    }
                    index++;
                }
                output += text.slice(start, index);
                continue;
            }
            code += text[index++];
        }
        flushCode();
        return output;
    }

    function collapseSqlCodeSegment(segment) {
        if (!String(segment || "").trim()) return segment ? " " : "";
        var collapsed = String(segment || "").replace(/\s+/g, " ").trim();
        if (/^\s/.test(segment)) collapsed = " " + collapsed;
        if (/\s$/.test(segment)) collapsed += " ";
        return collapsed;
    }

    function replaceWordPrefixInsensitive(input, needle, replacement) {
        return replacePhrasePrefixInsensitive(input, needle, replacement);
    }

    function replacePhrasePrefixInsensitive(input, needle, replacement) {
        var value = String(input || "");
        var leading = value.match(/^\s*/)[0];
        var rest = value.slice(leading.length);
        if (rest.slice(0, needle.length).toLowerCase() !== needle.toLowerCase()) return input;
        var next = rest.charAt(needle.length);
        if (next && /[A-Za-z0-9_]/.test(next)) return input;
        return leading + replacement + rest.slice(needle.length);
    }

    function splitWords(text) {
        var expanded = String(text || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
        return expanded.split(/[\s_-]+/).map(function (word) {
            return word.trim().toLowerCase();
        }).filter(Boolean);
    }

    function toCamelCase(text) {
        var words = splitWords(text);
        if (!words.length) return String(text || "");
        return words.map(function (word, index) {
            return index === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1);
        }).join("");
    }

    function toDelimitedCase(text, separator) {
        var words = splitWords(text);
        return words.length ? words.join(separator) : String(text || "");
    }

    function detectTimestamp(text) {
        var trimmed = String(text || "").trim();
        if (!/^\d{10}(\d{3})?$/.test(trimmed)) {
            return { ok: false, date: null, isMilliseconds: false };
        }
        var isMilliseconds = trimmed.length === 13;
        var numeric = Number(trimmed);
        var date = new Date(isMilliseconds ? numeric : numeric * 1000);
        var year = date.getFullYear();
        return {
            ok: year > 1975 && year < 2100,
            date: date,
            isMilliseconds: isMilliseconds
        };
    }

    function timestampToDate(text) {
        var detected = detectTimestamp(text);
        if (!detected.ok) return String(text || "");
        return formatLocalDateTime(detected.date);
    }

    function isDateLikeText(text) {
        var trimmed = String(text || "").trim();
        if (!trimmed || /^\d+$/.test(trimmed)) return false;
        if (!/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?|^\d{2}\/\d{2}\/\d{4}(?: \d{2}:\d{2}(?::\d{2})?)?$/.test(trimmed)) {
            return false;
        }
        return Number.isFinite(Date.parse(trimmed.replace(" ", "T")));
    }

    function dateToTimestamp(text) {
        var trimmed = String(text || "").trim();
        var parsed = Date.parse(trimmed.replace(" ", "T"));
        if (!Number.isFinite(parsed)) {
            return String(text || "");
        }
        return String(Math.floor(parsed / 1000));
    }

    function formatLocalDateTime(date) {
        function pad(value) {
            return String(value).padStart(2, "0");
        }
        return [
            date.getFullYear(),
            "-",
            pad(date.getMonth() + 1),
            "-",
            pad(date.getDate()),
            " ",
            pad(date.getHours()),
            ":",
            pad(date.getMinutes()),
            ":",
            pad(date.getSeconds())
        ].join("");
    }

    function applySmartAction(text, actionId) {
        var value = String(text || "");
        switch (actionId) {
            case "prettyJson": return prettyJson(value);
            case "minifyJson": return minifyJson(value);
            case "formatSql": return formatSql(value);
            case "minifySql": return minifySql(value);
            case "decodeJwt": return decodeJwt(value);
            case "timestampToDate": return timestampToDate(value);
            case "dateToTimestamp": return dateToTimestamp(value);
            case "upper": return value.toUpperCase();
            case "lower": return value.toLowerCase();
            case "camel": return toCamelCase(value);
            case "snake": return toDelimitedCase(value, "_");
            case "kebab": return toDelimitedCase(value, "-");
            case "base64Encode": return encodeBase64(value);
            case "base64Decode": return safeDecodeBase64(value);
            default: return value;
        }
    }

    function getSmartHistoryActions(entryOrText) {
        var text = typeof entryOrText === "string" ? entryOrText : String((entryOrText && entryOrText.text) || "");
        var format = normalizeSmartFormat((entryOrText && entryOrText.format) || detectSmartFormat(text));
        var actions = [];
        if (format === "json") actions.push({ id: "prettyJson", label: "Pretty" }, { id: "minifyJson", label: "Minify" });
        if (format === "sql") actions.push({ id: "formatSql", label: "Format SQL" }, { id: "minifySql", label: "Minify" });
        if (format === "jwt") actions.push({ id: "decodeJwt", label: "Decode JWT (unverified)" });
        if (format === "timestamp") actions.push({ id: "timestampToDate", label: "To Date" });
        if (format === "date") actions.push({ id: "dateToTimestamp", label: "To Epoch" });
        if (format === "base64") actions.push({ id: "base64Decode", label: "Decode b64" });
        if (text.trim()) {
            actions.push(
                { id: "upper", label: "UPPER" },
                { id: "lower", label: "lower" },
                { id: "camel", label: "camel" },
                { id: "snake", label: "snake" },
                { id: "kebab", label: "kebab" },
                { id: "base64Encode", label: "b64" }
            );
        }
        return actions;
    }

    function getLanguage(settingsOrLanguage, browserLanguage) {
        var requested = typeof settingsOrLanguage === "string" ? settingsOrLanguage : normalizeUiLanguage((settingsOrLanguage || {}).uiLanguage);
        if (requested !== "auto") return requested;
        var normalizedBrowserLanguage = String(browserLanguage || "").toLowerCase();
        if (normalizedBrowserLanguage.startsWith("vi")) return "vi";
        if (normalizedBrowserLanguage.startsWith("en")) return "en";
        return "auto";
    }

    function translate(settingsOrLanguage, key, fallback, browserLanguage) {
        var language = getLanguage(settingsOrLanguage, browserLanguage);
        if (language === "vi" && VI_RUNTIME_OVERRIDES[key]) return VI_RUNTIME_OVERRIDES[key];
        if (language === "vi" && VI_MESSAGES[key]) return VI_MESSAGES[key];
        return fallback || key;
    }

    // Clearing cannot be undone and also takes pinned items, so the button asks for a second click.
    // A double-click or a held Enter key is not that second click.
    function addConfirmedClick(button, getQuestion, action) {
        var label = "";
        var question = null;
        var timer = 0;
        var lastClickAt = 0;
        function reset() {
            clearTimeout(timer);
            if (question !== null && button.textContent === question) button.textContent = label;
            question = null;
        }
        button.addEventListener("click", function () {
            var isRepeat = Date.now() - lastClickAt < 500;
            lastClickAt = Date.now();
            // The page may have rewritten its labels meanwhile; then the question has to be asked again.
            if (question !== null && button.textContent === question) {
                if (isRepeat) return;
                reset();
                action();
                return;
            }
            clearTimeout(timer);
            label = button.textContent;
            question = getQuestion();
            button.textContent = question;
            timer = setTimeout(reset, 4000);
        });
        button.addEventListener("blur", reset);
    }

    // The focus moves on after a delete, so a held Enter key would delete one entry after another.
    function ignoreHeldEnter(event) {
        if (event.repeat && event.key === "Enter") event.preventDefault();
    }

    // The history lists are rebuilt after every change, which would drop the keyboard focus to the page.
    function rebuildKeepingFocus(list, rebuild) {
        var focused = list.contains(document.activeElement) ? document.activeElement : null;
        var getItems = function () { return Array.from(list.querySelectorAll(".history-item")); };
        var focusedItem = focused && focused.closest(".history-item");
        var index = getItems().indexOf(focusedItem);
        var key = (focused && focused.dataset.focusKey) || "";
        // A mouse user keeps the place on the page; a keyboard user has to see where the focus went.
        var preventScroll = !!focused && !focused.matches(":focus-visible");
        list.addEventListener("keydown", ignoreHeldEnter);
        rebuild();
        if (!focused) return;
        var items = getItems();
        var same = items.find(function (item) { return !!focusedItem && item.dataset.historyId === focusedItem.dataset.historyId; });
        var item = same || items[Math.min(Math.max(index, 0), items.length - 1)];
        // The next key press must not delete another entry, unless the user is deleting one after the other.
        // After a mouse press no focus ring shows, so not even Space, meant to scroll, may reach a button of another entry.
        if (preventScroll && !same) {
            list.focus({ preventScroll: true });
            return;
        }
        var isAllowed = !!same || !key.endsWith(":delete") || focused.dataset.pressed === "true";
        [
            item && isAllowed && item.querySelector('[data-focus-key$="' + CSS.escape(key.slice(key.lastIndexOf(":"))) + '"]'),
            item && item.querySelector("button, input"),
            list
        ].some(function (target) {
            if (target) target.focus({ preventScroll: preventScroll });
            return document.activeElement === target;
        });
    }

    // Each history entry has the same buttons, so their names say which entry they act on.
    function setEntryButtonText(button, text, item) {
        button.textContent = text;
        button.setAttribute("aria-label", text + ": " + getTextSnippet(item.snippet || item.text, 40));
    }

    function formatModifier(metaKey) {
        return String(metaKey || "Alt").replace(/([a-z])(?=[A-Z])/g, "$1 + ");
    }

    // One line per copy pastes as one row per copy in a spreadsheet; longer copies need a blank line between them.
    function joinCopiedTexts(texts) {
        return texts.join(texts.some(function (text) { return /[\r\n]/.test(text); }) ? "\n\n" : "\n");
    }

    // A smaller history size deletes entries for good, so it is only saved with the button that says how many.
    function addHistoryLimitField(field, button, options) {
        var pendingLimit = null;
        var acceptedExcess = 0;
        function setPending(limit) {
            pendingLimit = limit;
            if (limit === null && document.activeElement === button) field.focus();
            button.hidden = limit === null;
        }
        async function saveLimit(limit, accepted) {
            try {
                var stored = await safeStorageGet("local", { copyHistory: [] });
                if (field.value !== String(limit)) return;
                var excess = countUnpinned(stored.copyHistory) - limit;
                // The history may have grown since the button named a number; then it has to ask again.
                if (limit < options.getLimit() && excess > accepted) {
                    button.textContent = options.t("history_limit_confirm", "Save and delete the oldest items ({n})").replace("{n}", excess);
                    acceptedExcess = excess;
                    setPending(limit);
                    return;
                }
                setPending(null);
                await options.save(limit);
            } catch (error) {
                options.onError(error);
            }
        }
        field.addEventListener("change", function () {
            // A blank or invalid field keeps the stored limit.
            if (!field.value.trim()) field.value = String(options.getLimit());
            var limit = normalizeCopyHistoryLimit(field.value);
            field.value = String(limit);
            setPending(null);
            saveLimit(limit, 0);
        });
        button.addEventListener("click", function () {
            // Typing another number and clicking right away must not save a size nobody was asked about.
            if (pendingLimit === null || field.value !== String(pendingLimit)) return;
            saveLimit(pendingLimit, acceptedExcess);
        });
        return {
            show: function (limit) {
                if (pendingLimit === null && document.activeElement !== field) field.value = String(limit);
            }
        };
    }

    function formatRelativeTime(t, value) {
        var delta = Date.now() - Number(value || 0);
        if (!Number.isFinite(delta) || delta < 60000) return t("history_recency_now", "Just now");
        var minutes = Math.round(delta / 60000);
        if (minutes < 60) return t("history_recency_minutes", "{n}m ago").replace("{n}", minutes);
        var hours = Math.round(minutes / 60);
        if (hours < 24) return t("history_recency_hours", "{n}h ago").replace("{n}", hours);
        return t("history_recency_days", "{n}d ago").replace("{n}", Math.round(hours / 24));
    }

    function normalizeHistoryEntry(entry) {
        if (!entry) return null;
        var normalizedText = String(entry.text === undefined || entry.text === null ? "" : entry.text);
        if (!normalizedText.trim()) return null;
        var normalizedEntry = {
            id: String(entry.id || createHistoryId()),
            text: normalizedText,
            snippet: getTextSnippet(entry.snippet || normalizedText),
            createdAt: Number(entry.createdAt || Date.now()),
            source: String(entry.source || "click"),
            // Only the page matters here; the query and the fragment can hold reset or sign-in tokens.
            url: String(entry.url || "").replace(/[?#].*$/s, ""),
            hostname: normalizeDomain(entry.hostname || getHostnameFromUrl(entry.url || "")),
            mode: String(entry.mode || "copy"),
            format: normalizeSmartFormat(entry.format || detectSmartFormat(normalizedText)),
            pinned: !!entry.pinned,
            replayCount: Number(entry.replayCount || 0),
            lastReplayedAt: Number(entry.lastReplayedAt || 0)
        };
        if (SUPPORTED_HISTORY_TARGET_KINDS.includes(entry.targetKind)) {
            normalizedEntry.targetKind = entry.targetKind;
        }
        if (SUPPORTED_LINK_COPY_FORMATS.includes(entry.copyFormat)) {
            normalizedEntry.copyFormat = entry.copyFormat;
        }
        return normalizedEntry;
    }

    function pushHistoryEntry(entries, entry, limit) {
        var nextEntries = (Array.isArray(entries) ? entries : []).map(normalizeHistoryEntry).filter(Boolean);
        var maxItems = normalizeCopyHistoryLimit(limit === undefined || limit === null || limit === "" ? DEFAULT_COPY_HISTORY_LIMIT : limit);
        var normalizedEntry = normalizeHistoryEntry(entry);
        if (!normalizedEntry || maxItems === 0) return trimHistoryEntries(nextEntries, maxItems);

        var existing = nextEntries.find(function (item) { return item.text === normalizedEntry.text; });
        if (existing) {
            existing.snippet = normalizedEntry.snippet;
            existing.createdAt = normalizedEntry.createdAt;
            existing.source = normalizedEntry.source;
            existing.url = normalizedEntry.url;
            existing.hostname = normalizedEntry.hostname;
            existing.mode = normalizedEntry.mode;
            if (normalizedEntry.targetKind) existing.targetKind = normalizedEntry.targetKind;
            else delete existing.targetKind;
            if (normalizedEntry.copyFormat) existing.copyFormat = normalizedEntry.copyFormat;
            else delete existing.copyFormat;
            existing.pinned = existing.pinned || normalizedEntry.pinned;
            if (normalizedEntry.source === "history") {
                existing.replayCount += 1;
                existing.lastReplayedAt = normalizedEntry.createdAt;
            }
            nextEntries = nextEntries.filter(function (item) { return item.id !== existing.id; });
            nextEntries.unshift(existing);
        } else {
            nextEntries.unshift(normalizedEntry);
        }
        return trimHistoryEntries(nextEntries, maxItems);
    }

    function updateHistoryEntry(entries, historyId, updater, limit) {
        var maxItems = normalizeCopyHistoryLimit(limit === undefined || limit === null || limit === "" ? DEFAULT_COPY_HISTORY_LIMIT : limit);
        var updatedEntries = (Array.isArray(entries) ? entries : []).map(normalizeHistoryEntry).filter(Boolean).map(function (entry) {
            if (entry.id !== historyId) return entry;
            var updated = typeof updater === "function" ? updater(Object.assign({}, entry)) : entry;
            return normalizeHistoryEntry(Object.assign({}, entry, updated || {}));
        }).filter(Boolean);
        return trimHistoryEntries(updatedEntries, maxItems);
    }

    function createHistoryId() {
        return Date.now() + "-" + Math.random().toString(16).slice(2);
    }

    function countUnpinned(entries) {
        return (Array.isArray(entries) ? entries : []).filter(function (entry) { return entry && !entry.pinned; }).length;
    }

    function compareNewestFirst(a, b) {
        return Number(b.createdAt || 0) - Number(a.createdAt || 0);
    }

    function trimHistoryEntries(entries, maxUnpinned) {
        var unpinned = 0;
        return (Array.isArray(entries) ? entries : []).filter(function (entry) {
            if (entry.pinned) return true;
            if (unpinned >= maxUnpinned) return false;
            unpinned += 1;
            return true;
        });
    }

    // Imported entries only fill free places: they never replace a stored entry. Newest first, pinned kept.
    function mergeImportedHistory(currentEntries, importedEntries, limit) {
        var current = (Array.isArray(currentEntries) ? currentEntries : []).map(normalizeHistoryEntry).filter(Boolean);
        var byText = new Map(current.map(function (entry) { return [entry.text, entry]; }));
        var seenIds = new Set(current.map(function (entry) { return entry.id; }));
        var added = [];
        (Array.isArray(importedEntries) ? importedEntries : []).forEach(function (raw) {
            var entry = normalizeHistoryEntry(raw);
            if (!entry) return;
            var existing = byText.get(entry.text);
            if (existing) {
                existing.pinned = !!(existing.pinned || entry.pinned);
                return;
            }
            if (seenIds.has(entry.id)) entry.id = createHistoryId();
            byText.set(entry.text, entry);
            seenIds.add(entry.id);
            added.push(entry);
        });
        var maxItems = normalizeCopyHistoryLimit(limit === undefined || limit === null || limit === "" ? DEFAULT_COPY_HISTORY_LIMIT : limit);
        var kept = trimHistoryEntries(current, maxItems);
        var room = maxItems - countUnpinned(kept);
        var merged = kept.concat(trimHistoryEntries(added.sort(compareNewestFirst), room)).sort(compareNewestFirst);
        return {
            history: merged,
            addedIds: added.map(function (entry) { return entry.id; })
        };
    }

    var BACKUP_FORMAT = "copy-text-without-selecting-backup";

    function buildBackup(settings, history, exportedAt) {
        return {
            format: BACKUP_FORMAT,
            version: 1,
            exportedAt: new Date(exportedAt || Date.now()).toISOString(),
            settings: mergeSettings(settings),
            history: (Array.isArray(history) ? history : []).map(normalizeHistoryEntry).filter(Boolean)
        };
    }

    function parseBackup(json) {
        var data;
        try {
            data = typeof json === "string" ? JSON.parse(json) : json;
        } catch (error) {
            throw new Error("The file is not valid JSON.");
        }
        if (!data || data.format !== BACKUP_FORMAT || data.version !== 1) {
            throw new Error("The file is not a Copy Text Without Selecting backup.");
        }
        return {
            settings: data.settings && typeof data.settings === "object" ? mergeSettings(data.settings) : null,
            history: Array.isArray(data.history) ? data.history.map(normalizeBackupEntry).filter(Boolean) : []
        };
    }

    // Untrusted file input: keep timestamps finite and never in the future, so entries cannot pin themselves on top.
    function normalizeBackupEntry(raw) {
        if (!raw || typeof raw !== "object" || typeof raw.text !== "string") return null;
        var createdAt = Number(raw.createdAt);
        var now = Date.now();
        var safe = Object.assign({}, raw, {
            id: typeof raw.id === "string" || typeof raw.id === "number" ? String(raw.id) : "",
            createdAt: Number.isFinite(createdAt) && createdAt > 0 ? Math.min(createdAt, now) : 1,
            // Rebuilt from the text, so the list cannot show something else than what gets copied.
            snippet: ""
        });
        return normalizeHistoryEntry(safe);
    }

    function deleteHistoryEntries(entries, ids) {
        var idSet = new Set(Array.isArray(ids) ? ids : [ids]);
        return (Array.isArray(entries) ? entries : []).map(normalizeHistoryEntry).filter(function (entry) {
            return entry && !idSet.has(entry.id);
        });
    }

    function sortHistoryEntries(entries, sortBy) {
        var nextEntries = (Array.isArray(entries) ? entries : []).map(normalizeHistoryEntry).filter(Boolean).slice();
        switch (sortBy) {
            case "oldest":
                return nextEntries.sort(function (left, right) { return left.createdAt - right.createdAt; });
            case "replayed":
                return nextEntries.sort(function (left, right) { return (right.replayCount - left.replayCount) || (right.createdAt - left.createdAt); });
            case "pinned":
                return nextEntries.sort(function (left, right) { return Number(!!right.pinned) - Number(!!left.pinned) || (right.createdAt - left.createdAt); });
            default:
                return nextEntries.sort(function (left, right) { return right.createdAt - left.createdAt; });
        }
    }

    // The day on the user's clock; an ISO date would be the UTC day.
    function getLocalDateKey(date) {
        return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(function (part) {
            return String(part).padStart(2, "0");
        }).join("-");
    }

    function groupHistoryEntries(entries, groupBy) {
        if (!groupBy || groupBy === "none") return [{ key: "all", label: "", entries: entries }];
        var groups = new Map();
        (Array.isArray(entries) ? entries : []).map(normalizeHistoryEntry).filter(Boolean).forEach(function (entry) {
            var key = "other";
            if (groupBy === "domain") key = entry.hostname || "other";
            else if (groupBy === "source") key = entry.source || "other";
            else if (groupBy === "date") key = getLocalDateKey(new Date(entry.createdAt));
            if (!groups.has(key)) groups.set(key, { key: key, label: key, entries: [] });
            groups.get(key).entries.push(entry);
        });
        return Array.from(groups.values());
    }

    function normalizeAnalytics(rawAnalytics) {
        var input = rawAnalytics || {};
        var totals = Object.assign({}, DEFAULT_ANALYTICS.totals, input.totals || {});
        var toastCounts = Object.assign({}, DEFAULT_ANALYTICS.toastCounts, input.toastCounts || {});
        var domainStats = {};
        Object.keys(input.domainStats || {}).forEach(function (hostname) {
            var normalizedHost = normalizeDomain(hostname);
            if (!normalizedHost) return;
            var value = input.domainStats[hostname] || {};
            domainStats[normalizedHost] = {
                totalActions: Number(value.totalActions || 0),
                copied: Number(value.copied || 0),
                shortcuts: Number(value.shortcuts || 0),
                selectionCopies: Number(value.selectionCopies || 0),
                historyReplays: Number(value.historyReplays || 0),
                blockedExcluded: Number(value.blockedExcluded || 0),
                editableSkipped: Number(value.editableSkipped || 0),
                lastUsedAt: Number(value.lastUsedAt || 0)
            };
        });
        return {
            totals: totals,
            toastCounts: toastCounts,
            domainStats: domainStats,
            lastUpdatedAt: Number(input.lastUpdatedAt || 0)
        };
    }

    function ensureDomainStats(analytics, hostname, timestamp) {
        if (!hostname) return null;
        if (!analytics.domainStats[hostname]) {
            analytics.domainStats[hostname] = {
                totalActions: 0,
                copied: 0,
                shortcuts: 0,
                selectionCopies: 0,
                historyReplays: 0,
                blockedExcluded: 0,
                editableSkipped: 0,
                lastUsedAt: timestamp
            };
        }
        analytics.domainStats[hostname].lastUsedAt = timestamp;
        return analytics.domainStats[hostname];
    }

    function incrementCounter(container, key) {
        container[key] = Number(container[key] || 0) + 1;
    }

    function recordAnalyticsEvent(rawAnalytics, event) {
        var analytics = normalizeAnalytics(rawAnalytics);
        var timestamp = Number((event && event.timestamp) || Date.now());
        var hostname = normalizeDomain((event && event.hostname) || getHostnameFromUrl((event && event.url) || ""));
        var domainStats = ensureDomainStats(analytics, hostname, timestamp);
        var type = String((event && event.type) || "");
        var toastKind = String((event && event.toastKind) || "");

        switch (type) {
            case "copy":
                incrementCounter(analytics.totals, "totalActions"); incrementCounter(analytics.totals, "copied");
                if (domainStats) { incrementCounter(domainStats, "totalActions"); incrementCounter(domainStats, "copied"); }
                break;
            case "nativeCopy":
                incrementCounter(analytics.totals, "totalActions"); incrementCounter(analytics.totals, "nativeCopies");
                if (domainStats) { incrementCounter(domainStats, "totalActions"); incrementCounter(domainStats, "copied"); }
                break;
            case "selectionCopy":
                incrementCounter(analytics.totals, "totalActions"); incrementCounter(analytics.totals, "selectionCopies");
                if (domainStats) { incrementCounter(domainStats, "totalActions"); incrementCounter(domainStats, "selectionCopies"); }
                break;
            case "shortcut":
                incrementCounter(analytics.totals, "shortcuts");
                if (domainStats) incrementCounter(domainStats, "shortcuts");
                break;
            case "historyReplayCopy":
                incrementCounter(analytics.totals, "totalActions"); incrementCounter(analytics.totals, "historyReplayCopy"); incrementCounter(analytics.totals, "historyReplayCount");
                if (domainStats) { incrementCounter(domainStats, "totalActions"); incrementCounter(domainStats, "historyReplays"); }
                break;
            case "blockedExcluded":
                incrementCounter(analytics.totals, "excludedBlocked");
                if (domainStats) incrementCounter(domainStats, "blockedExcluded");
                break;
            case "editableSkipped":
                incrementCounter(analytics.totals, "editableSkipped");
                if (domainStats) incrementCounter(domainStats, "editableSkipped");
                break;
            case "historyPinned":
                analytics.totals.historyPinnedCount = Math.max(0, Number(analytics.totals.historyPinnedCount || 0) + 1);
                break;
            case "historyUnpinned":
                analytics.totals.historyPinnedCount = Math.max(0, Number(analytics.totals.historyPinnedCount || 0) - 1);
                break;
        }

        if (toastKind) {
            if (analytics.toastCounts.hasOwnProperty(toastKind)) incrementCounter(analytics.toastCounts, toastKind);
        }
        analytics.lastUpdatedAt = timestamp;
        return analytics;
    }

    function getTopDomainStats(rawAnalytics, limit) {
        var analytics = normalizeAnalytics(rawAnalytics);
        var maxItems = Math.max(1, Number(limit) || 5);
        return Object.keys(analytics.domainStats).map(function (hostname) {
            var stats = analytics.domainStats[hostname];
            return {
                hostname: hostname,
                totalActions: stats.totalActions,
                copied: stats.copied,
                shortcuts: stats.shortcuts,
                selectionCopies: stats.selectionCopies,
                historyReplays: stats.historyReplays,
                blockedExcluded: stats.blockedExcluded,
                editableSkipped: stats.editableSkipped,
                lastUsedAt: stats.lastUsedAt
            };
        }).sort(function (left, right) {
            return right.totalActions - left.totalActions || right.lastUsedAt - left.lastUsedAt;
        }).slice(0, maxItems);
    }

    function filterHistoryEntries(entries, filters) {
        var search = String((filters && filters.search) || "").trim().toLowerCase();
        var source = String((filters && filters.source) || "all");
        var hostnameFilter = String((filters && filters.hostname) || "all");
        var hostname = hostnameFilter === "all" ? "" : normalizeDomain(hostnameFilter);
        var pinnedOnly = !!(filters && filters.pinnedOnly);

        return (Array.isArray(entries) ? entries : []).map(normalizeHistoryEntry).filter(Boolean).filter(function (item) {
            var itemHostname = normalizeDomain(item.hostname || getHostnameFromUrl(item.url || ""));
            var haystack = [String(item.text || ""), String(item.snippet || ""), itemHostname].join("\n").toLowerCase();
            if (search && !haystack.includes(search)) return false;
            if (source !== "all" && item.source !== source) return false;
            if (hostname && itemHostname !== hostname) return false;
            if (pinnedOnly && !item.pinned) return false;
            return true;
        });
    }

    function getHistoryHostOptions(entries) {
        var seen = new Set();
        return (Array.isArray(entries) ? entries : []).map(function (item) {
            return normalizeDomain(item && (item.hostname || getHostnameFromUrl(item.url || "")));
        }).filter(function (hostname) {
            if (!hostname || seen.has(hostname)) return false;
            seen.add(hostname);
            return true;
        }).sort();
    }

    function sanitizeText(text) {
        return String(text || "")
            .replace(/\u200B/g, "")            // zero-width spaces
            .replace(/\u200C/g, "")            // zero-width non-joiner
            .replace(/\u200D/g, "")            // zero-width joiner
            .replace(/\uFEFF/g, "")            // BOM
            .replace(/\u00A0/g, " ")           // non-breaking space → regular space
            .replace(/[ \t]+/g, " ")           // collapse horizontal whitespace
            .replace(/(\r?\n){3,}/g, "\n\n")   // max 2 consecutive newlines
            .trim();
    }

    function isExtensionContextValid() {
        try {
            return typeof chrome !== "undefined"
                && !!chrome.runtime
                && typeof chrome.runtime.id === "string"
                && chrome.runtime.id.length > 0;
        } catch (error) {
            return false;
        }
    }

    function isExtensionContextInvalidatedError(error) {
        var message = String((error && error.message) || error || "");
        return /Extension context invalidated/i.test(message);
    }

    async function safeChromeAsync(action, fallbackValue) {
        if (!isExtensionContextValid()) {
            return fallbackValue;
        }

        try {
            return await action();
        } catch (error) {
            if (isExtensionContextInvalidatedError(error)) {
                return fallbackValue;
            }

            throw error;
        }
    }

    async function safeStorageGet(area, defaults) {
        return safeChromeAsync(function () {
            return chrome.storage[area].get(defaults);
        }, defaults);
    }

    async function safeStorageSet(area, value) {
        return safeChromeAsync(async function () {
            await chrome.storage[area].set(value);
            return true;
        }, false);
    }

    async function safeTabsQuery(queryInfo) {
        return safeChromeAsync(function () {
            return chrome.tabs.query(queryInfo);
        }, []);
    }

    async function safeExecuteScript(details) {
        return safeChromeAsync(function () {
            return chrome.scripting.executeScript(details);
        }, []);
    }

    async function safeSendMessage(tabId, message, options) {
        return safeChromeAsync(function () {
            return chrome.tabs.sendMessage(tabId, message, options);
        }, null);
    }

    async function safeOpenOptionsPage() {
        return safeChromeAsync(async function () {
            await chrome.runtime.openOptionsPage();
            return true;
        }, false);
    }

    function addListenerSafely(eventObject, listener) {
        if (!isExtensionContextValid() || !eventObject || typeof eventObject.addListener !== "function") {
            return false;
        }

        try {
            eventObject.addListener(listener);
            return true;
        } catch (error) {
            if (isExtensionContextInvalidatedError(error)) {
                return false;
            }

            throw error;
        }
    }

    function removeListenerSafely(eventObject, listener) {
        if (!eventObject || typeof eventObject.removeListener !== "function") {
            return false;
        }

        try {
            eventObject.removeListener(listener);
            return true;
        } catch (error) {
            if (isExtensionContextInvalidatedError(error)) {
                return false;
            }

            throw error;
        }
    }

module.exports = {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    DEFAULT_ANALYTICS: DEFAULT_ANALYTICS,
    SUPPORTED_META_KEYS: SUPPORTED_META_KEYS,
    SUPPORTED_UI_LANGUAGES: SUPPORTED_UI_LANGUAGES,
    SUPPORTED_LINK_COPY_FORMATS: SUPPORTED_LINK_COPY_FORMATS,
    SMART_FORMATS: SMART_FORMATS,
    UI_MESSAGES: VI_MESSAGES,
    addConfirmedClick: addConfirmedClick,
    rebuildKeepingFocus: rebuildKeepingFocus,
    setEntryButtonText: setEntryButtonText,
    formatModifier: formatModifier,
    joinCopiedTexts: joinCopiedTexts,
    addHistoryLimitField: addHistoryLimitField,
    countUnpinned: countUnpinned,
    formatRelativeTime: formatRelativeTime,
    normalizeDomain: normalizeDomain,
    normalizeExcludedDomains: normalizeExcludedDomains,
    normalizeMetaKey: normalizeMetaKey,
    normalizeToastDuration: normalizeToastDuration,
    normalizeUiLanguage: normalizeUiLanguage,
    normalizeLinkCopyFormat: normalizeLinkCopyFormat,
    normalizeCopyHistoryLimit: normalizeCopyHistoryLimit,
    mergeSettings: mergeSettings,
    stripTrackingParams: stripTrackingParams,
    buildTextFragmentUrl: buildTextFragmentUrl,
    mergeImportedHistory: mergeImportedHistory,
    buildBackup: buildBackup,
    parseBackup: parseBackup,
    isExcludedHost: isExcludedHost,
    buildExcludeMatches: buildExcludeMatches,
    getCopyMode: getCopyMode,
    isPrimaryModifierPressed: isPrimaryModifierPressed,
    isModifierKeyEvent: isModifierKeyEvent,
    isEditableSurface: isEditableSurface,
    toggleDomain: toggleDomain,
    splitDomainList: splitDomainList,
    removeCoveringDomains: removeCoveringDomains,
    getLocalDateKey: getLocalDateKey,
    getHostnameFromUrl: getHostnameFromUrl,
    getTextSnippet: getTextSnippet,
    detectSmartFormat: detectSmartFormat,
    normalizeSmartFormat: normalizeSmartFormat,
    prettyJson: prettyJson,
    minifyJson: minifyJson,
    formatSql: formatSql,
    minifySql: minifySql,
    decodeJwt: decodeJwt,
    timestampToDate: timestampToDate,
    dateToTimestamp: dateToTimestamp,
    applySmartAction: applySmartAction,
    getSmartHistoryActions: getSmartHistoryActions,
    getLanguage: getLanguage,
    translate: translate,
    normalizeHistoryEntry: normalizeHistoryEntry,
    pushHistoryEntry: pushHistoryEntry,
    updateHistoryEntry: updateHistoryEntry,
    deleteHistoryEntries: deleteHistoryEntries,
    sortHistoryEntries: sortHistoryEntries,
    groupHistoryEntries: groupHistoryEntries,
    normalizeAnalytics: normalizeAnalytics,
    recordAnalyticsEvent: recordAnalyticsEvent,
    getTopDomainStats: getTopDomainStats,
    filterHistoryEntries: filterHistoryEntries,
    getHistoryHostOptions: getHistoryHostOptions,
    sanitizeText: sanitizeText,
    isExtensionContextValid: isExtensionContextValid,
    isExtensionContextInvalidatedError: isExtensionContextInvalidatedError,
    safeChromeAsync: safeChromeAsync,
    safeStorageGet: safeStorageGet,
    safeStorageSet: safeStorageSet,
    safeTabsQuery: safeTabsQuery,
    safeExecuteScript: safeExecuteScript,
    safeSendMessage: safeSendMessage,
    safeOpenOptionsPage: safeOpenOptionsPage,
    addListenerSafely: addListenerSafely,
    removeListenerSafely: removeListenerSafely,
};

function createOptionsUi(context) {
  function t(key, fallback) {
    // chrome.i18n follows the browser, so it would undo a manual switch to English.
    const text = context.getSettings().uiLanguage === "en" ? fallback : chrome.i18n.getMessage(key) || fallback;
    return context.utils.translate(context.getSettings(), key, text, chrome.i18n.getUILanguage());
  }

  function setText(id, fallback) {
    const element = document.getElementById(id);
    if (element) {
      element.textContent = t(id, fallback);
    }
  }

  function setSelectOptionText(selectId, value, text) {
    const select = document.getElementById(selectId);
    const option = select && select.querySelector('option[value="' + value + '"]');
    if (option) {
      option.textContent = text;
    }
  }

  function setHistorySelectOptions() {
    setSelectOptionText("history_source_filter", "all", t("history_filter_all", "All"));
    setSelectOptionText("history_source_filter", "click", t("history_filter_click", "Click"));
    setSelectOptionText("history_source_filter", "shortcut", t("history_filter_shortcut", "Shortcut"));
    setSelectOptionText("history_source_filter", "history", t("history_filter_history", "History replay"));
    setSelectOptionText("history_source_filter", "native", t("history_filter_native", "Native copy"));
    setSelectOptionText("history_domain_filter", "all", t("history_filter_all", "All"));
    setSelectOptionText("history_sort", "newest", t("history_sort_newest", "Newest"));
    setSelectOptionText("history_sort", "oldest", t("history_sort_oldest", "Oldest"));
    setSelectOptionText("history_sort", "replayed", t("history_sort_replayed", "Most replayed"));
    setSelectOptionText("history_group", "none", t("history_group_none", "None"));
    setSelectOptionText("history_group", "domain", t("history_group_domain", "Domain"));
    setSelectOptionText("history_group", "source", t("history_group_source", "Source"));
    setSelectOptionText("history_group", "date", t("history_group_date", "Date"));
  }

  function setLinkCopyFormatOptions() {
    setSelectOptionText("link_copy_format", "markdown", t("link_copy_format_markdown", "Markdown"));
    setSelectOptionText("link_copy_format", "text", t("link_copy_format_text", "Text only"));
    setSelectOptionText("link_copy_format", "url", t("link_copy_format_url", "URL only"));
  }

  async function renderHowTo() {
    const commands = await chrome.commands.getAll();
    const withShortcut = function (name, text, unsetText) {
      const command = commands.find(function (item) { return item.name === name; });
      return command && command.shortcut ? text.replace("{shortcut}", command.shortcut) : unsetText;
    };
    const settings = context.getSettings();
    const key = context.utils.formatModifier(settings.metaKey);
    document.getElementById("how_to_list").replaceChildren(...[
      t("how_to_click", "{key} + click copies what the outline shows.").replace("{key}", key),
      settings.previewEnabled && t("how_to_scroll", "Scroll while the outline is visible to take more or less, such as a whole paragraph or a single table cell."),
      t("how_to_double_click", "{key} + double-click copies a link that opens the page at that text.").replace("{key}", key),
      settings.keyboardShortcutEnabled && withShortcut("copy-focused-target",
        t("how_to_shortcut", "{shortcut} copies the selection, the focused element, or the element under the mouse."),
        t("how_to_shortcut_unset", "No shortcut is set to copy the selection, the focused element, or the element under the mouse. Set one at chrome://extensions/shortcuts.")),
      withShortcut("toggle-collect-mode",
        t("how_to_collect", "{shortcut} turns collect mode on or off: copies are joined together."),
        t("how_to_collect_unset", "No shortcut is set for collect mode, which joins copies together. Set one at chrome://extensions/shortcuts.")),
    ].filter(Boolean).map(function (text) {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }));
  }

  function applyMessages() {
    document.documentElement.lang = context.utils.getLanguage(context.getSettings(), chrome.i18n.getUILanguage()) === "vi" ? "vi" : "en";
    setText("settings_eyebrow", "Settings");
    setText("how_to_title", "How to use");
    renderHowTo().catch(function (error) {
      console.warn("Showing the usage card failed.", error);
    });
    document.getElementById("version_link").textContent = t("version_link", "Version {version} · See the latest version").replace("{version}", chrome.runtime.getManifest().version);
    setText("settings_title", "Copy text with Alt-Click");
    setText("settings_intro", "Configure how copy gestures, hover previews, and safe-mode protections behave across websites.");
    setText("tab_general", "General");
    setText("tab_sites", "Sites");
    setText("tab_feedback", "Feedback");
    setText("tab_language", "Language");
    setText("tab_history", "History");
    setText("general_section_title", "General controls");
    setText("meta_key_label", "Copy modifier");
    setText("meta_key_help", "Hold your copy modifier and click to copy page content quickly.");
    setText("link_copy_format_label", "Link copy format");
    setText("link_copy_format_help", "Choose Markdown, visible text, or the resolved URL when copying a link.");
    setLinkCopyFormatOptions();
    setText("preview_enabled_label", "Hover preview");
    setText("preview_enabled_help", "Hold the copy modifier to preview. Scroll while the outline is visible to expand or contract the target.");
    setText("avoid_editable_label", "Skip editable apps");
    setText("avoid_editable_help", "Avoid contenteditable editors and rich text surfaces where copy gestures might be disruptive.");
    setText("clean_link_tracking_label", "Clean tracking from links");
    setText("clean_link_tracking_help", "Remove click-tracking parameters such as utm_source and fbclid from copied links.");
    setText("backup_title", "Backup");
    setText("backup_help", "Save settings and copy history to a file, for example before reinstalling the extension.");
    setText("backup_export_button", "Export backup");
    setText("backup_import_button", "Import backup");
    setText("keyboard_shortcut_enabled_label", "Keyboard shortcut mode");
    setText("keyboard_shortcut_enabled_help", "Allow the browser shortcut to copy the selection, the focused element, or the element under the mouse without clicking.");
    setText("keyboard_shortcut_hint", "You can customize the extension shortcut in chrome://extensions/shortcuts.");
    setText("sites_section_title", "Excluded domains");
    setText("unlocked_domains_title", "Unlocked sites");
    setText("unlocked_domains_help", "Sites where copy unlock is on. Turn it on from the popup while you are on the site.");
    setText("excluded_domains_add_label", "Add domain");
    setText("add_domain_button", "Add domain");
    document.getElementById("domain_input").placeholder = t("excluded_domains_add_placeholder", "example.com");
    setText("excluded_domains_import_label", "Bulk paste domains");
    setText("excluded_domains_import_help", "Paste one domain per line and click Apply.");
    setText("apply_bulk_button", "Apply list");
    setText("excluded_domains_help", "Enter one domain per line. Excluded domains disable both hover previews and copy actions. Example: figma.com blocks figma.com and all of its subdomains.");
    setText("feedback_title", "Feedback behavior");
    setText("toast_duration_label", "Feedback duration");
    setText("toast_duration_help", "Controls how long the floating feedback remains visible.");
    setText("toast_duration_unit", "ms");
    setText("language_title", "Language");
    setText("ui_language_label", "Extension language");
    setText("ui_language_help", "Auto follows the browser locale. English and Vietnamese are available as manual overrides.");
    setText("ui_language_auto", "Auto");
    setText("ui_language_en", "English");
    setText("ui_language_vi", "Tiếng Việt");
    setText("history_title", "Copy history");
    setText("analytics_title", "Local analytics");
    setText("reset_analytics_button", "Reset analytics");
    setText("analytics_total_actions", "Total actions");
    setText("analytics_selection_actions", "Selection-first copies");
    setText("analytics_native_actions", "Native copies");
    setText("analytics_shortcut_actions", "Shortcut usage");
    setText("analytics_blocked_actions", "Blocked attempts");
    setText("analytics_toast_events", "Toast events");
    setText("analytics_top_domains", "Top domains");
    setText("history_search_label", "Search history");
    document.getElementById("history_search").placeholder = t("history_search_placeholder", "Search copied text or hostname");
    setText("history_filter_source_label", "Source");
    setText("history_filter_domain_label", "Domain");
    setText("history_sort_label", "Sort by");
    setText("history_group_label", "Group by");
    setHistorySelectOptions();
    setText("copy_history_limit_label", "Saved history items");
    setText("copy_history_limit_help", "How many recent copied entries should be kept locally.");
    setText("history_bulk_toggle_button", "Select items");
    setText("history_bulk_cancel_button", "Cancel selection");
    setText("history_bulk_copy_button", "Copy selected");
    setText("history_bulk_delete_button", "Delete selected");
    setText("clear_history_button", "Clear history");
  }

  function showStatus(message, durationMs) {
    const status = document.getElementById("save_status");
    status.textContent = message;
    clearTimeout(showStatus.timerId);
    showStatus.timerId = setTimeout(function () {
      status.textContent = "";
    }, durationMs || 1800);
  }

  return {
    t,
    setText,
    setSelectOptionText,
    setHistorySelectOptions,
    setLinkCopyFormatOptions,
    applyMessages,
    showStatus,
  };
}

module.exports = {
  createOptionsUi,
};

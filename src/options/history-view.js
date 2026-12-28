function createOptionsHistoryView(context) {
  // Every copy renders the list again; keep open transform panels across renders.
  const openTransformIds = new Set();

  function normalizeSourceClass(source) {
    if (source == "click") return "extension";
    if (source == "shortcut") return "shortcut";
    if (source == "history") return "history";
    if (source == "native") return "native";
    return "unknown";
  }

  function createHistoryChip(label, extraClass) {
    const chip = document.createElement("span");
    chip.className = "history-chip" + (extraClass ? " " + extraClass : "");
    chip.textContent = label;
    return chip;
  }

  function formatAbsoluteTime(value) {
    const timestamp = Number(value || 0);
    if (!Number.isFinite(timestamp) || !timestamp) {
      return "";
    }

    try {
      return new Intl.DateTimeFormat(undefined, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(timestamp));
    } catch (error) {
      return new Date(timestamp).toLocaleString();
    }
  }

  function populateHistoryDomainFilter(history) {
    const filter = document.getElementById("history_domain_filter");
    const currentValue = context.state.historyFilters.hostname;
    const hosts = context.utils.getHistoryHostOptions(history);

    filter.textContent = "";

    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = context.ui.t("history_filter_all", "All");
    filter.appendChild(allOption);

    hosts.forEach(function (hostname) {
      const option = document.createElement("option");
      option.value = hostname;
      option.textContent = hostname;
      filter.appendChild(option);
    });

    filter.value = hosts.includes(currentValue) ? currentValue : "all";
    context.state.historyFilters.hostname = filter.value;
  }

  async function renderHistoryAndAnalytics() {
    const current = await context.utils.safeStorageGet("local", {
      copyAnalytics: context.utils.DEFAULT_ANALYTICS,
    });

    const history = await loadHistory();
    const analytics = context.utils.normalizeAnalytics(current.copyAnalytics);

    populateHistoryDomainFilter(history);
    context.analytics.renderAnalytics(analytics);
    context.utils.rebuildKeepingFocus(document.getElementById("options_history_list"), function () { renderHistory(history); });
  }

  function groupHistory(history) {
    const { sort, group } = context.state.historyFilters;
    return context.utils.groupHistoryEntries(context.utils.sortHistoryEntries(history, sort), group);
  }

  function renderHistory(history) {
    const filteredHistory = context.utils.filterHistoryEntries(history, context.state.historyFilters);
    const groupedHistory = groupHistory(filteredHistory);
    const list = document.getElementById("options_history_list");
    list.textContent = "";

    if (!filteredHistory.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.setAttribute("role", "listitem");
      empty.textContent = history.length
        ? context.ui.t("history_no_results", "No matching history entries.")
        : context.ui.t("copy_history_empty", "No copied items yet.");
      list.appendChild(empty);
      updateBulkToolbar();
      return;
    }

    groupedHistory.forEach(function (group) {
      if (context.state.historyFilters.group != "none") {
        const groupWrap = document.createElement("div");
        groupWrap.className = "history-group";
        groupWrap.setAttribute("role", "listitem");

        const groupLabel = document.createElement("div");
        groupLabel.className = "history-group-label";
        groupLabel.textContent = getGroupLabel(group);
        groupWrap.appendChild(groupLabel);

        const groupList = document.createElement("div");
        groupList.className = "history-group";
        groupList.setAttribute("role", "list");
        groupList.setAttribute("aria-label", groupLabel.textContent);
        group.entries.forEach(function (item) {
          groupList.appendChild(createHistoryItem(item));
        });
        groupWrap.appendChild(groupList);
        list.appendChild(groupWrap);
        return;
      }

      group.entries.forEach(function (item) {
        list.appendChild(createHistoryItem(item));
      });
    });

    updateBulkToolbar();
  }

  function createHistoryItem(item) {
    const wrapper = document.createElement("div");
    wrapper.className = "history-item";
    wrapper.dataset.historyId = item.id;
    wrapper.setAttribute("role", "listitem");
    wrapper.classList.toggle("selected", context.state.selectedHistoryIds.has(item.id));

    const top = document.createElement("div");
    top.className = "history-top";

    const itemKey = String(item.id || "");
    const content = document.createElement("div");
    content.className = "field-group";

    if (context.state.bulkSelectionMode) {
      const selector = document.createElement("input");
      selector.type = "checkbox";
      selector.dataset.focusKey = itemKey + ":select";
      selector.setAttribute("aria-label", item.snippet || item.text);
      selector.checked = context.state.selectedHistoryIds.has(item.id);
      selector.addEventListener("change", function () {
        if (selector.checked) {
          context.state.selectedHistoryIds.add(item.id);
        } else {
          context.state.selectedHistoryIds.delete(item.id);
        }
        updateBulkToolbar();
        wrapper.classList.toggle("selected", context.state.selectedHistoryIds.has(item.id));
      });
      content.appendChild(selector);
    }

    const snippet = document.createElement("div");
    snippet.className = "history-snippet";
    snippet.textContent = item.snippet || item.text;

    const meta = createHistoryMeta(item);

    content.appendChild(snippet);
    content.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "history-actions";

    const copyButton = document.createElement("button");
    copyButton.className = "secondary-button";
    copyButton.type = "button";
    copyButton.dataset.focusKey = itemKey + ":copy";
    context.utils.setEntryButtonText(copyButton, context.ui.t("history_copy_button", "Copy again"), item);
    copyButton.addEventListener("click", function () {
      replayHistory(item);
    });

    const deleteButton = document.createElement("button");
    deleteButton.className = "secondary-button";
    deleteButton.type = "button";
    deleteButton.dataset.focusKey = itemKey + ":delete";
    context.utils.setEntryButtonText(deleteButton, context.ui.t("history_delete_button", "Delete"), item);
    deleteButton.addEventListener("click", function () {
      deleteButton.dataset.pressed = "true";
      deleteHistoryItem(item.id, item.text);
    });

    const fullText = document.createElement("pre");
    fullText.className = "history-fulltext";
    fullText.hidden = true;
    fullText.textContent = item.text;

    const expandButton = document.createElement("button");
    expandButton.className = "secondary-button";
    expandButton.type = "button";
    expandButton.dataset.focusKey = itemKey + ":expand";
    context.utils.setEntryButtonText(expandButton, context.ui.t("history_expand_button", "View full text"), item);
    expandButton.addEventListener("click", function () {
      const isHidden = fullText.hidden;
      fullText.hidden = !isHidden;
      context.utils.setEntryButtonText(expandButton, isHidden
        ? context.ui.t("history_collapse_button", "Hide full text")
        : context.ui.t("history_expand_button", "View full text"), item);
    });

    actions.appendChild(copyButton);
    actions.appendChild(expandButton);
    actions.appendChild(deleteButton);
    top.appendChild(content);
    wrapper.appendChild(top);
    wrapper.appendChild(actions);

    const smartActions = createSmartActions(item);
    if (smartActions) {
      const transformButton = document.createElement("button");
      transformButton.className = "secondary-button";
      transformButton.type = "button";
      transformButton.dataset.focusKey = itemKey + ":transform";
      context.utils.setEntryButtonText(transformButton, context.ui.t("history_transform_button", "Transform"), item);
      const isOpen = openTransformIds.has(itemKey);
      transformButton.setAttribute("aria-expanded", String(isOpen));
      smartActions.hidden = !isOpen;
      smartActions.id = "options-smart-actions-" + itemKey.replace(/[^\w-]/g, "");
      transformButton.setAttribute("aria-controls", smartActions.id);
      transformButton.addEventListener("click", function () {
        const expanded = smartActions.hidden;
        smartActions.hidden = !expanded;
        transformButton.setAttribute("aria-expanded", String(expanded));
        if (expanded) {
          openTransformIds.add(itemKey);
        } else {
          openTransformIds.delete(itemKey);
        }
      });
      actions.insertBefore(transformButton, deleteButton);
      wrapper.appendChild(smartActions);
    }

    wrapper.appendChild(fullText);

    return wrapper;
  }

  function createHistoryMeta(item) {
    const sourceMap = {
      click: context.ui.t("copy_history_source_click", "Extension click"),
      shortcut: context.ui.t("copy_history_source_shortcut", "Extension shortcut"),
      history: context.ui.t("copy_history_source_history", "History replay"),
      native: context.ui.t("copy_history_source_native", "Native copy"),
    };
    const meta = document.createElement("div");
    meta.className = "history-meta";
    meta.appendChild(createHistoryChip(sourceMap[item.source] || item.source, "source-" + normalizeSourceClass(item.source)));

    const timeChip = createHistoryChip(context.utils.formatRelativeTime(context.ui.t, item.createdAt), "time-chip");
    timeChip.title = formatAbsoluteTime(item.createdAt);
    meta.appendChild(timeChip);

    const hostname = item.hostname || context.utils.getHostnameFromUrl(item.url || "");
    if (hostname) {
      meta.appendChild(createHistoryChip(hostname, "domain-chip"));
    }

    const format = context.utils.normalizeSmartFormat(item.format || context.utils.detectSmartFormat(item.text));
    if (format !== "plain") {
      meta.appendChild(createHistoryChip(format.toUpperCase(), "format-" + format));
    }

    if (item.replayCount) {
      meta.appendChild(createHistoryChip(context.ui.t("history_replay_count", "Copied again ×{n}").replace("{n}", item.replayCount), "replay-chip"));
    }

    return meta;
  }

  async function replayHistory(item) {
    try {
      await navigator.clipboard.writeText(item.text);
      context.ui.showStatus(context.ui.t("copy_history_recopied", "Copied from history"));
      await recordReplayUsage(item, "historyReplayCopy", item.text);
    } catch (error) {
      context.ui.showStatus(error.message || "Clipboard error");
    }
  }

  async function deleteHistoryItem(historyId, text) {
    context.state.selectedHistoryIds.delete(historyId);
    await sendHistoryMessage("COPY_TEXT_LOCAL_HISTORY_DELETE", {
      id: historyId,
      text: text || "",
    });
    await renderHistoryAndAnalytics();
    context.ui.showStatus(context.ui.t("history_deleted", "History item deleted"));
  }

  function createSmartActions(item) {
    const actions = context.utils.getSmartHistoryActions(item);
    if (!actions.length) {
      return null;
    }

    const container = document.createElement("div");
    container.className = "history-smart-actions";

    actions.forEach(function (action) {
      const button = document.createElement("button");
      button.className = "secondary-button smart-action-button";
      button.type = "button";
      button.dataset.focusKey = String(item.id || "") + ":action:" + action.id;
      context.utils.setEntryButtonText(button, context.ui.t("smart_" + action.id, action.label), item);
      button.addEventListener("click", function () {
        replaySmartAction(item, action);
      });
      container.appendChild(button);
    });

    return container;
  }

  async function replaySmartAction(item, action) {
    const output = context.utils.applySmartAction(item.text, action.id);
    if (!output) {
      return;
    }

    try {
      await navigator.clipboard.writeText(output);
      context.ui.showStatus(context.ui.t("smart_" + action.id, action.label) + ": " + context.ui.t("toast_copied", "Copied!"));
      await recordReplayUsage(Object.assign({}, item, {
        text: output,
        snippet: context.utils.getTextSnippet(output),
        format: context.utils.detectSmartFormat(output),
      }), "historyReplayCopy", output);
    } catch (error) {
      context.ui.showStatus(error.message || "Clipboard error");
    }
  }

  async function recordReplayUsage(item, analyticsType, replayText) {
    const hostname = item.hostname || context.utils.getHostnameFromUrl(item.url || "");
    const text = replayText || item.text;
    const entry = {
      text,
      snippet: context.utils.getTextSnippet(text),
      source: "history",
      mode: "copy",
      url: item.url || "",
      hostname: hostname,
      format: context.utils.detectSmartFormat(text),
    };
    await sendHistoryMessage("COPY_TEXT_LOCAL_HISTORY_ADD", {
      entry,
      limit: context.state.settings.copyHistoryLimit,
    });
    await sendHistoryMessage("COPY_TEXT_LOCAL_HISTORY_ANALYTICS", {
      events: [{ type: analyticsType, hostname: hostname, toastKind: "status" }],
    });
  }

  async function clearHistory() {
    await sendHistoryMessage("COPY_TEXT_LOCAL_HISTORY_CLEAR");
    context.state.selectedHistoryIds.clear();
    context.state.bulkSelectionMode = false;
    await renderHistoryAndAnalytics();
    context.ui.showStatus(context.ui.t("copy_history_cleared", "History cleared"));
  }

  async function resetAnalytics() {
    await context.utils.safeStorageSet("local", { copyAnalytics: context.utils.DEFAULT_ANALYTICS });
    await renderHistoryAndAnalytics();
    context.ui.showStatus(context.ui.t("analytics_reset_done", "Analytics reset"));
  }

  function enableBulkSelection() {
    context.state.bulkSelectionMode = true;
    context.state.selectedHistoryIds.clear();
    renderHistoryAndAnalytics();
  }

  function disableBulkSelection() {
    context.state.bulkSelectionMode = false;
    context.state.selectedHistoryIds.clear();
    updateBulkToolbar();
    renderHistoryAndAnalytics();
    context.ui.showStatus(context.ui.t("history_selection_cleared", "Selection cleared"));
  }

  async function bulkDeleteHistory() {
    if (!context.state.selectedHistoryIds.size) {
      return;
    }
    const history = await loadHistory();
    const items = history.filter(function (item) {
      return context.state.selectedHistoryIds.has(item.id);
    }).map(function (item) {
      return { id: item.id, text: item.text };
    });
    await sendHistoryMessage("COPY_TEXT_LOCAL_HISTORY_DELETE", {
      ids: Array.from(context.state.selectedHistoryIds),
      items,
    });
    context.state.selectedHistoryIds.clear();
    context.state.bulkSelectionMode = false;
    await renderHistoryAndAnalytics();
    context.ui.showStatus(context.ui.t("history_bulk_done", "Bulk action completed"));
  }

  async function bulkReplayHistory() {
    if (!context.state.selectedHistoryIds.size) {
      return;
    }

    const history = await loadHistory();
    // In the order shown on the page; selected items that a filter now hides come last.
    const items = groupHistory(context.utils.filterHistoryEntries(history, context.state.historyFilters)).concat(groupHistory(history))
      .flatMap(function (group) { return group.entries; });
    const texts = Array.from(new Map(items.map(function (item) { return [item.id, item]; })).values()).filter(function (item) {
      return context.state.selectedHistoryIds.has(item.id);
    }).map(function (item) { return item.text; });
    const combinedText = context.utils.joinCopiedTexts(texts).trim();
    if (!combinedText) {
      return;
    }

    try {
      await navigator.clipboard.writeText(combinedText);
      context.ui.showStatus(context.ui.t("history_bulk_done", "Bulk action completed"));
    } catch (error) {
      context.ui.showStatus(error.message || "Clipboard error");
    }
  }

  async function loadHistory() {
    const response = await sendHistoryMessage("COPY_TEXT_LOCAL_HISTORY_LIST", {
      limit: Math.max(context.state.settings.copyHistoryLimit || 0, 250),
    }, false);
    if (response && response.ok && response.payload && Array.isArray(response.payload.history)) {
      return response.payload.history;
    }
    const current = await context.utils.safeStorageGet("local", { copyHistory: [] });
    return Array.isArray(current.copyHistory) ? current.copyHistory : [];
  }

  async function sendHistoryMessage(type, payload, throwOnFailure) {
    const response = await context.utils.safeChromeAsync(function () {
      return chrome.runtime.sendMessage({
        type,
        payload: payload || {},
      });
    }, null);
    if ((!response || !response.ok) && throwOnFailure !== false) {
      const message = response && response.error && response.error.message
        ? response.error.message
        : "History operation failed.";
      throw new Error(message);
    }
    return response;
  }

  function updateBulkToolbar() {
    const selectedCount = context.state.selectedHistoryIds.size;
    const hasSelection = selectedCount > 0;
    // The count also covers selected items that the current search hides.
    const countText = hasSelection ? " (" + selectedCount + ")" : "";
    document.getElementById("history_bulk_delete_button").textContent = context.ui.t("history_bulk_delete_button", "Delete selected") + countText;
    document.getElementById("history_bulk_copy_button").textContent = context.ui.t("history_bulk_copy_button", "Copy selected") + countText;
    document.getElementById("history_bulk_toggle_button").hidden = context.state.bulkSelectionMode;
    document.getElementById("history_bulk_cancel_button").hidden = !context.state.bulkSelectionMode;
    document.getElementById("history_bulk_delete_button").hidden = !context.state.bulkSelectionMode;
    document.getElementById("history_bulk_copy_button").hidden = !context.state.bulkSelectionMode;
    document.getElementById("history_bulk_delete_button").disabled = !hasSelection;
    document.getElementById("history_bulk_copy_button").disabled = !hasSelection;
  }

  function getGroupLabel(group) {
    const other = context.ui.t("history_group_other", "Other");
    if (context.state.historyFilters.group == "source") {
      const sourceMap = {
        click: context.ui.t("copy_history_source_click", "Extension click"),
        shortcut: context.ui.t("copy_history_source_shortcut", "Extension shortcut"),
        history: context.ui.t("copy_history_source_history", "History replay"),
        native: context.ui.t("copy_history_source_native", "Native copy"),
      };
      return sourceMap[group.key] || other;
    }

    if (context.state.historyFilters.group == "date") {
      const day = new Date();
      if (group.key == context.utils.getLocalDateKey(day)) return context.ui.t("history_group_today", "Today");
      day.setDate(day.getDate() - 1);
      if (group.key == context.utils.getLocalDateKey(day)) return context.ui.t("history_group_yesterday", "Yesterday");
      return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(group.entries[0].createdAt));
    }

    return group.key == "other" ? other : group.label;
  }

  return {
    renderHistoryAndAnalytics,
    enableBulkSelection,
    disableBulkSelection,
    bulkDeleteHistory,
    bulkReplayHistory,
    clearHistory,
    resetAnalytics,
  };
}

module.exports = {
  createOptionsHistoryView,
};

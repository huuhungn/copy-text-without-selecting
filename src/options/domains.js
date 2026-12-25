function createDomainsController(context) {
  async function addDomainFromInput() {
    const input = document.getElementById("domain_input");
    if (!input.value.trim() || rejectInvalidDomain([input.value])) {
      return;
    }
    // Read storage again so a change made meanwhile in the popup is not overwritten.
    const stored = context.utils.mergeSettings(await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS));
    await saveExcludedDomains(context.utils.normalizeExcludedDomains(stored.excludedDomains.concat(input.value)).sort());
    input.value = "";
  }

  async function applyBulkDomains() {
    const box = document.getElementById("excluded_domains_bulk");
    // Saving only the valid lines would silently drop the others.
    if (rejectInvalidDomain(context.utils.splitDomainList(box.value))) {
      return;
    }
    const domains = context.utils.normalizeExcludedDomains(box.value);
    await saveExcludedDomains(domains);
    box.value = domains.join("\n");
  }

  function rejectInvalidDomain(values) {
    const invalid = values.find(function (value) { return value.trim() && !context.utils.normalizeDomain(value); });
    if (!invalid) {
      return false;
    }
    context.ui.showStatus(context.ui.t("domain_invalid", "Not saved. Not a valid domain: {value}").replace("{value}", function () { return invalid.trim(); }), 6000);
    return true;
  }

  async function saveExcludedDomains(excludedDomains) {
    await context.utils.safeStorageSet("sync", { excludedDomains });
    context.settingsForm.setSettings(Object.assign({}, context.state.settings, { excludedDomains }));
    await renderExcludedDomains();
    context.ui.showStatus(context.ui.t("save_status_saved", "Saved"));
  }

  // Renders both domain lists on the Sites tab; the name stays for its existing callers.
  async function renderExcludedDomains() {
    renderDomainList("excluded_domains_list", "excludedDomains", context.ui.t("excluded_domains_empty", "No excluded domains yet."));
    renderDomainList("unlocked_domains_list", "unlockCopyDomains", context.ui.t("unlocked_domains_empty", "No unlocked sites."));
  }

  function renderDomainList(listId, settingKey, emptyText) {
    const list = document.getElementById(listId);
    if (!list) {
      return;
    }
    list.textContent = "";

    const domains = context.state.settings[settingKey] || [];
    if (!domains.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.setAttribute("role", "listitem");
      empty.textContent = emptyText;
      list.appendChild(empty);
      return;
    }

    domains.forEach(function (domain) {
      const item = document.createElement("div");
      item.className = "domain-item";
      item.setAttribute("role", "listitem");

      const row = document.createElement("div");
      row.className = "domain-row";

      const name = document.createElement("div");
      name.className = "domain-name";
      name.textContent = domain;

      const remove = document.createElement("button");
      remove.className = "secondary-button";
      remove.type = "button";
      remove.textContent = context.ui.t("domain_remove_button", "Remove");
      remove.setAttribute("aria-label", remove.textContent + " " + domain);
      remove.addEventListener("click", async function () {
        // Read storage again so a change made meanwhile in the popup is not overwritten.
        const stored = context.utils.mergeSettings(await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS));
        const next = stored[settingKey].filter(function (item) { return item !== domain; });
        await context.utils.safeStorageSet("sync", { [settingKey]: next });
        context.settingsForm.setSettings(Object.assign({}, context.state.settings, { [settingKey]: next }));
        await renderExcludedDomains();
        context.ui.showStatus(context.ui.t("save_status_saved", "Saved"));
      });

      row.appendChild(name);
      row.appendChild(remove);
      item.appendChild(row);
      list.appendChild(item);
    });
  }

  return {
    addDomainFromInput,
    applyBulkDomains,
    renderExcludedDomains,
  };
}

module.exports = {
  createDomainsController,
};

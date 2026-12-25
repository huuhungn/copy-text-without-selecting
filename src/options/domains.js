function createDomainsController(context) {
  async function addDomainFromInput() {
    const input = document.getElementById("domain_input");
    const normalized = context.utils.normalizeDomain(input.value);
    if (!normalized) {
      return;
    }

    context.state.settings.excludedDomains = context.utils.toggleDomain(context.state.settings.excludedDomains, normalized);
    document.getElementById("excluded_domains_bulk").value = context.state.settings.excludedDomains.join("\n");
    input.value = "";

    await context.utils.safeStorageSet("sync", context.state.settings);
    await renderExcludedDomains();
    context.ui.showStatus(context.ui.t("save_status_saved", "Saved"));
  }

  async function applyBulkDomains() {
    context.state.settings.excludedDomains = context.utils.normalizeExcludedDomains(document.getElementById("excluded_domains_bulk").value);
    document.getElementById("excluded_domains_bulk").value = context.state.settings.excludedDomains.join("\n");

    await context.utils.safeStorageSet("sync", context.state.settings);
    await renderExcludedDomains();
    context.ui.showStatus(context.ui.t("save_status_saved", "Saved"));
  }

  // Renders both domain lists on the Sites tab; the name stays for its existing callers.
  async function renderExcludedDomains() {
    renderDomainList("excluded_domains_list", "excludedDomains", context.ui.t("excluded_domains_empty", "No excluded domains yet."), function () {
      document.getElementById("excluded_domains_bulk").value = context.state.settings.excludedDomains.join("\n");
    });
    renderDomainList("unlocked_domains_list", "unlockCopyDomains", context.ui.t("unlocked_domains_empty", "No unlocked sites."), function () {});
  }

  function renderDomainList(listId, settingKey, emptyText, afterRemove) {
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
        context.state.settings[settingKey] = next;
        afterRemove();
        await context.utils.safeStorageSet("sync", { [settingKey]: next });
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

# Privacy Disclosure

Copy Text Without Selecting is a local-first Chrome extension. The project does
not operate a server and the extension does not include accounts, advertising,
telemetry, cloud history, or a desktop companion application.

## Data handled

- Text copied by the user, source page addresses without their query and
  fragment, hostnames, timestamps, and history action metadata are stored in
  `chrome.storage.local` for copy history. Values of fields recognised by their
  type or name as password, one-time-code, card, token, or key fields are copied
  but not stored, also when the page's own button copies them. A secret that a
  page shows as ordinary text, or that its button copies from a closed shadow root
  or another frame, is not recognised. Text areas inside a copied table, form, or
  paragraph add nothing to the copy.
- Nothing is stored for copies made in an Incognito window.
- Usage counters shown in the local analytics view are stored in
  `chrome.storage.local`.
- Preferences, excluded domains, and unlocked sites are stored in
  `chrome.storage.sync`. Chrome
  may synchronize this settings data through the user's browser account when
  Chrome Sync is enabled. This synchronization is provided and controlled by
  Chrome, not by this project.
- Clipboard content is written only when the user invokes a copy action.
- A backup file is created only when the user clicks "Export backup". It holds
  the user's settings and copy history, is saved by Chrome's download flow to a
  location the user controls, and is never uploaded by the extension.

Apart from Chrome's optional settings synchronization described above, the
extension does not intentionally transmit copied text, browsing history,
settings, or analytics to the project maintainer or third-party services.

## Permissions

- `activeTab`: identify and act on the current tab when the user uses popup or
  keyboard-shortcut controls.
- `scripting`: register the extension's content script on supported web pages.
- `storage`: save preferences, excluded domains, local history, and local
  analytics.
- `clipboardWrite`: write the text selected by the user's copy action.
- `alarms`: perform periodic local history maintenance.
- `http://*/*` and `https://*/*`: make modifier-assisted copying available on
  ordinary websites. The extension does not use these permissions to send page
  content to an external service.

## Retention and deletion

Users control the history limit and can clear history or analytics from the
extension settings. Removing the extension lets Chrome remove its stored data.
Synced settings may remain subject to Chrome's own synchronization and account
retention behavior.

## Changes and questions

Material privacy changes will be documented in release notes and this file.
Questions can be opened at
<https://github.com/huuhungn/copy-text-without-selecting/issues>.

# Copy Text Without Selecting

An independently maintained Chrome MV3 extension for copying text without
manually selecting it first.

This repository is the canonical home of the project:
[huuhungn/copy-text-without-selecting](https://github.com/huuhungn/copy-text-without-selecting).

The extension is distributed free through GitHub Releases and loaded as an
unpacked Chrome extension. It is not distributed through the Chrome Web Store.

## Screenshots

| Quick controls and recent history | Full settings | Searchable history |
| --- | --- | --- |
| ![Extension popup](docs/screenshots/popup.png) | ![General settings](docs/screenshots/options-general.png) | ![History and local analytics](docs/screenshots/options-history.png) |

## Features

- Copy text from page elements with a configurable modifier key
- Hover preview overlay while holding the modifier
- Configurable link copy output: Markdown, visible text, or resolved URL
- Click-tracking parameters (`utm_*`, `fbclid`, `gclid`, and similar) removed from copied links
- Copy toast that says what was copied, such as "Table · 3 rows" or "Link · Markdown"
- Smart copy formatting for images and structured developer text
- Text copied the way the page lays it out: lines, list numbers, table columns, and code without its line numbers or copy button
- KaTeX and MathJax 4 formulas copied as their TeX source, alone, in a sentence, or in a selection; MathJax 3 and plain MathML formulas, which carry no TeX, are written out on one line, such as `(a+b)/2`
- Domain blacklist that disables both preview and copy behavior
- Quick popup controls for the current site
- Full tabbed settings center for General, Sites, Feedback, Language, and History
- User-selectable UI language override with English and Vietnamese
- Copy history panel with quick re-copy and delete actions
- Backup export and import for settings and copy history, handy before reinstalling
- Search and filter controls for local copy history
- Local analytics dashboard for copy, shortcut, block, domain, and selection activity
- Keyboard shortcut (`Alt+Shift+Y`) for the selection, the focused element, or the element under the mouse
- Scroll while holding the copy modifier to change what is copied: down for one table cell or one list item, up for the sentence, paragraph, or container around a text
- Collect mode (`Alt+Shift+G`): join several copies into one clipboard entry
- Hold the copy modifier and double-click to copy a link that opens the page scrolled to that text, highlighted
- Per-site copy unlock from the popup for pages that block selecting, right-click, or `Ctrl+C`
- Safe mode to skip rich-text editors and editable app surfaces; a read-only CodeMirror, Ace, or Monaco viewer still copies the line under the mouse
- Developer smart actions for JSON, SQL, JWT, timestamps, case transforms, and Base64

## Download

- [Latest GitHub release](https://github.com/huuhungn/copy-text-without-selecting/releases/latest)

Download the Chrome zip, extract it, open `chrome://extensions`, enable
**Developer mode**, choose **Load unpacked**, and select the extracted folder.

Keep that folder in a permanent location and replace its contents in place when
updating so the unpacked extension identity and local data remain stable. See
[INSTALL.md](INSTALL.md) for checksum, upgrade, and uninstall instructions.

## Description

Install the extension, hold the configured modifier key, and click the target text.

The clicked text is copied immediately without manual selection in the common case.

## Architecture

- `src/background/` contains the MV3 startup, registration, shortcut, and local history-maintenance source modules
- `src/content/` contains content-script source for hover preview, extraction, copy behavior, history, and analytics
- `src/popup/` contains quick-control popup source modules
- `src/options/` contains settings and history-management source modules
- `src/shared/` contains shared settings, history, analytics, i18n, and runtime-safe Chrome API helpers
- `dist/chrome/` is the generated unpacked extension artifact

## Settings

- **Copy modifier**: `Alt`, `Ctrl`, `Shift`, or a combination such as `Alt + Ctrl`
- **Link copy format**: `Markdown` (default), visible `Text`, or resolved `URL`
- **Clean tracking from links**: removes click-tracking parameters from copied links (on by default)
- **Hover preview**: toggles the dashed target overlay
- **Skip editable apps**: avoids contenteditable editors and rich text surfaces
- **Feedback duration**: controls how long copy feedback remains visible
- **Excluded domains**: one hostname per line, matched against the host and its subdomains
- **Extension language**: `Auto`, `English`, or `Vietnamese`
- **Copy history size**: controls how many recent copied items remain available. A smaller size that deletes entries asks first; a copy larger than 1 MB is not kept in the history
- **History search/filter**: filter by source and domain from the options page
- **Local analytics**: summary cards and top domains, stored locally only
- **Backup**: exports settings and history to a JSON file and imports it back without duplicating entries. Stored entries are never replaced: the history size grows when both do not fit
- **Keyboard shortcut mode**: lets `Alt+Shift+Y` (change it in `chrome://extensions/shortcuts`) copy without a click. It takes the selection first, then an element focused with the keyboard (except a text field), then the element under the mouse
- **Collect mode**: press `Alt+Shift+G` (change it in `chrome://extensions/shortcuts`) to start collecting; each copy is added to the clipboard, until you press the shortcut again. One-line copies are put on a line each, so they paste as rows of a spreadsheet; when a copy has several lines, a blank line separates the copies. Collecting ends when the page reloads or navigates, and copies inside iframes are not collected. The toolbar icon shows how many copies are collected in the current tab
- **Link to text**: a double-click with the copy modifier copies a `#:~:text=` link to the clicked text. When the same short text appears more than once, the link adds the neighbouring text so it opens the copy you clicked
- **Unlock copy on this site** (popup): restores text selection, the context menu, and copy keys on the current site; off by default. Editors and form fields keep their own copy behavior, and a block the page sets up before the extension loads can still win. The Sites tab of the options page lists unlocked sites and removes them

## Limits

- Chrome's built-in PDF viewer, `chrome://` pages, and the Chrome Web Store do not
  allow extensions, so nothing can be copied there. PDF viewers that render text
  in the page itself work like any other page.
- Closed shadow roots cannot be read. Alt-Click copies the text around them; open
  shadow roots and iframes, including `srcdoc` and `blob:` frames, are supported.
- Password, one-time-code, card, and other secret fields can be copied, but their value is
  left out of the copy history. Nothing copied in an Incognito window is stored.
- Only real clicks and key presses copy; events a page creates itself are ignored.

## Development Target

- The repository is maintained for **Chrome MV3**
- `manifest.json` is the only supported shipping manifest
- Authored JavaScript source lives under `src/`
- Load unpacked from `dist/chrome/`, not from the repository root
- Releases and development decisions are made in this repository without an
  upstream synchronization requirement

## Development

Install the locked dependencies and Playwright browser once:

```bash
npm ci
npx playwright install chromium
```

Run the fast contract checks:

```bash
npm run validate
```

Run the browser automation smoke suite:

```bash
npm run test:e2e
```

Check locally that release packaging is reproducible:

```bash
npm run check:release-reproducibility
```

Official release ZIPs are built from semantic-version tags by the
**Release Package** GitHub Actions workflow. Local packages are for validation
only and must not be uploaded as release assets.

Refresh repository screenshots after a user-interface change:

```bash
npm run screenshots:release
```

Regenerate PNG icons from the original vector source:

```bash
npm run icons:generate
```

Release maintainers should follow the
[free GitHub release checklist](docs/free-release-checklist.md) and use the
[reviewed listing copy](docs/github-release-listing.md). Publishing is always a
separate explicit step.

## Manual Test Fixtures

The repo includes fixture pages and a checklist for manual browser verification:

- `fixtures/audit-regressions.html`
- `fixtures/basic-copy.html`
- `fixtures/code-editors.html`
- `fixtures/editable-surfaces.html`
- `fixtures/formula-selection.html`
- `fixtures/frames-and-dialogs.html`
- `fixtures/google-like-buttons.html`
- `fixtures/iframe-copy.html` (loads `iframe-inner.html`)
- `fixtures/keyboard-shortcut.html`
- `fixtures/locked-copy.html`
- `fixtures/mathml-formulas.html`
- `fixtures/repeated-text.html`
- `fixtures/scope-preview.html`
- `fixtures/selection-copy.html`
- `fixtures/semantic-actions.html`
- `fixtures/table-copy.html`
- `fixtures/tables-and-code.html`
- `fixtures/text-fidelity.html`
- `docs/browser-manual-test-checklist.md`

Serve the fixtures over HTTP before testing:

```bash
python -m http.server 4173
```

The build output is written to `dist/chrome/` and the packaged archive is written to `dist/`.

## Privacy

- Copy history and analytics stay in `chrome.storage.local`.
- Preferences and excluded domains use `chrome.storage.sync`; Chrome may sync
  them through the user's browser account when Chrome Sync is enabled.
- The project does not operate a server or collect copied text, browsing data,
  settings, or analytics.
- The extension does not require an account, project-operated cloud service,
  telemetry, or a companion desktop application.

See the complete [privacy disclosure](PRIVACY.md), including permission purposes
and deletion behavior.

## Project History and Credits

This project is an independent continuation of the original
[YujiSoftware/copy-text-without-selecting](https://github.com/YujiSoftware/copy-text-without-selecting)
project, which was released under the MIT License. The original copyright and
license notice remain in `LICENSE.txt`.

The current icon is an original project asset maintained in
[`assets/icon.svg`](assets/icon.svg).

## License

[MIT](LICENSE.txt) — including the retained original copyright notice and the
copyright notice for this independently maintained version.

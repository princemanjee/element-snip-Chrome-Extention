# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Element Snip is a Manifest V3 Chrome extension (also Edge and Brave). It hides page elements the user clicks and keeps them hidden on that site on later visits. It is plain JavaScript with no dependencies, no build step, no bundler, no linter and no tests. `README.md` is the user-facing manual and describes the intended behavior of every feature.

## Running it

- Load: `chrome://extensions` → Developer mode → **Load unpacked** → choose the repo folder.
- After editing, click the reload icon on the extension card. Tabs that are already open keep the old `content.js` until you reload them. The popup and background worker fall back to injecting the script (see below), and the `__elementSnipLoaded` guard stops the script running twice in one page.
- Debug: the background worker has an "Inspect views: service worker" link on the extension card. For the popup, right-click it and choose Inspect. `content.js` logs to the page's own DevTools console.

## Architecture

Three parts. They talk through `chrome.storage.local` and `chrome.runtime`/`chrome.tabs` messages:

- **`content.js`**: injected at `document_start` into every top-level frame (`all_frames: false`). It applies hide rules and runs the picker UI. It is one IIFE.
- **`popup.js` / `popup.html` / `popup.css`**: the toolbar popup. It has a "This site" tab (list, peek, restore, per-site disable, global pause) and an "All sites" tab (every site, plus export/import).
- **`background.js`**: handles the `Alt+Shift+H` command (`toggle-picker`) and sets the toolbar badge count when a tab sends a `count` message.

### Storage schema (shared contract, so keep all three parts in sync)

- `site:<host>` → `{ rules: Rule[], disabled: boolean }`. Here `<host>` is `location.hostname` with a leading `www.` removed. `content.js` (`HOST`) and `popup.js` (`host`) each work out this key on their own, so a change to the normalization has to be made in both files.
- `Rule` = `{ id, selector, label, page, created }`.
- `paused` → boolean. When true, every site's rules are off.
- A site entry with no rules and `disabled: false` is deleted from storage, not stored empty (`saveSite` in `content.js`, `putSite` in `popup.js`).
- The popup usually writes to storage directly instead of messaging the page. `content.js` picks up the change through `chrome.storage.onChanged` and re-renders.
- Export file format: `{ app: 'element-snip', version: 1, data: <whole storage dump> }`. Import merges by rule `id` and never overwrites existing rules.

### How hiding works

`render()` writes one `<selector>{display:none!important}` line per rule into a `<style data-element-snip="rules">` attached to `document.documentElement`. A MutationObserver re-attaches it if the site rewrites the document head or root. A selector that fails to parse only drops its own line. Peek takes a rule out of the style for 4 s (`peekId`) and adds a dashed outline through a second style element.

### Selector building (`buildSelector` in `content.js`)

This is the core heuristic and the most delicate code. It walks up from the clicked element, up to 7 levels, and returns the shortest chain that matches only that element. Rules it follows:
- IDs containing 3+ digits or 8+ hex characters become a prefix match (`[id^="div-gpt-ad-"]`) when the prefix is 5+ characters long. Otherwise the ID is not used.
- CSS-module classes (`Name-module__hash__part`) become two `[class*=…]` matches on the stable parts. Short hash-like classes, `css-*`/`sc-*`/`jsx-*`/`emotion-*` classes, and state classes (`active`, `open`, `is-hidden`, …) are skipped. At most 2 classes are used per element.
- If the chain is not unique, it tries again with `:nth-of-type` added to the last step. The last resort is a full positional path from `body`, which is fragile.

### Messages handled by `content.js`

`toggle-picker`, `start-picker`, `stop-picker`, `undo` (async), `peek` {id}, `match-counts` (used by the popup for "N on this page" / "not on this page"), `ping` (returns `host`; the popup uses it when `tab.url` is not available).

Both `popup.js` and `background.js` have their own copy of `sendToTab`. If `sendMessage` fails, it injects `content.js` with `chrome.scripting.executeScript` and retries. This covers tabs that were open before the extension was installed. On restricted pages (chrome://, Web Store) the retry also fails, and callers must catch that.

### Picker UI

It lives in a closed shadow root on a custom `<element-snip-ui>` host with the maximum z-index. A full-screen transparent `.shield` captures every pointer event so clicks never reach the page. `elementAt()` turns off the shield's `pointer-events` for a moment to find the element underneath. `narrowStack` records the targets passed through on Up/W, so Down/S can step back. Keyboard handling is a capture-phase `keydown` listener on `window`, added only while picking. "Undo last" removes the rule with the newest `created` timestamp.

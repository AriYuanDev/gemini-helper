# CLAUDE.md

See `AGENTS.md` for coding style, commit conventions, build/lint/test commands, and security tips.

## What This Is

A Chrome extension (MV3) that enhances Gemini at `gemini.google.com`. No build step, no npm — all vanilla JS served directly. The sole vendored dep is `lib/markdown-it.min.js`.

## Architecture

Three execution contexts cooperate via messaging:

### background.js — Service Worker
- Monitors Gemini API traffic (`batchexecute`, `StreamGenerate`) via `chrome.webRequest`
- Tracks per-tab generation state with 5-minute TTL (`tabGenState`)
- Fires desktop notifications only when: tab is backgrounded, request exceeded 1s, and generation gate is valid
- Routes messages between options page and content scripts
- Periodic cleanup (60s) prevents memory leaks in `ongoingRequests`

### injector.js — Content Script (Isolated World)
Five internal modules, all in one file:

| Module | Purpose |
|--------|---------|
| `StateMonitor` | Watches for "Stop responding" button; sends `GEN_STARTED`/`GEN_FINISHED` to background (500ms debounce) |
| `MarkdownPatcher` | Fixes `**bold**` rendering via `markdown-it` inline parse + surgical range replacement |
| `UIEnhancer` | Injects scroll-to-bottom button, scroll lock toggle, TTS listen buttons; hides disclaimer |
| `TimelineUI` | Floating panel listing all prompts/responses with jump-to-message navigation |
| `TabTitleManager` | Syncs browser tab title to conversation subject |
| `ModeSwitcher` | Auto-selects preferred Gemini mode (Fast/Thinking/Pro) on page load and SPA navigation |

### scroll-blocker.js — Content Script (MAIN World, `document_start`)
- Intercepts all programmatic scroll APIs (`scrollTo`, `scrollIntoView`, `scrollTop` setter, `focus`, etc.)
- Overrides Page Visibility API (`document.hidden` → false, blocks `visibilitychange`)
- 2-second grace period on SPA navigation (`pushState`/`replaceState`) to allow legitimate scrolls
- Toggled via `window.postMessage` with action `MSG_SCROLL_TOGGLE`

### constants.js — Shared by all contexts
- `G_SETTINGS` — storage keys (`scrollBlockerEnabled`, `notificationEnabled`, `defaultMode`)
- `G_ACTIONS` — all message action strings
- `G_CONSTANTS` — timeline deny list, error keywords, generation duration threshold

## Messaging Flow

```
Options page ──chrome.runtime.sendMessage──▶ Background
Background ──chrome.storage + chrome.tabs.sendMessage──▶ Injector (Isolated)
Injector ──window.postMessage──▶ Scroll-Blocker (MAIN)
Injector ──chrome.runtime.sendMessage──▶ Background (gen state, notify requests)
```

Cross-world communication (Isolated ↔ MAIN) uses `window.postMessage` because `chrome.runtime` is unavailable in MAIN world scripts.

## Key Files

```
manifest.json        MV3 config, permissions, content script wiring
background.js        Service worker
injector.js          Content script (Isolated world) — all UI modules
scroll-blocker.js    Content script (MAIN world) — scroll/visibility interception
constants.js         Shared enums and settings (loaded in both worlds)
options.html/js      Settings UI (scroll toggle, notification toggle, default mode)
sidepanel.html/js    Side panel iframe wrapper + refresh button
injector.css         All injected styles
rules.json           Declarative Net Request — strips X-Frame-Options/CSP for side panel
lib/markdown-it.min.js  Vendored, do not modify
```

## Feature ↔ Module Map

| Feature | Files | Storage Key | Messages |
|---------|-------|-------------|----------|
| Scroll blocking | scroll-blocker.js, UIEnhancer | `scrollBlockerEnabled` | `MSG_SCROLL_TOGGLE` |
| Notifications | background.js, StateMonitor | `notificationEnabled` | `GEN_STARTED`, `GEN_FINISHED`, `SHOW_NOTIFY` |
| Timeline | TimelineUI in injector.js | — | `TIMELINE_UPDATE` |
| Markdown fix | MarkdownPatcher in injector.js | — | — |
| Tab title sync | TabTitleManager in injector.js | — | — |
| Default mode | ModeSwitcher in injector.js, options | `defaultMode` | — |
| Side panel | sidepanel.html/js, rules.json | — | — |

## Common Tasks

**Adding a new setting:** Add key to `G_SETTINGS` in constants.js → wire toggle in options.js → broadcast via background.js → handle in injector.js.

**Adding a new UI element:** Add to `UIEnhancer._injectControls()` in injector.js → style in injector.css → prefix DOM IDs with `gemini-helper-`.

**Debugging:** Isolated world logs appear in the extension's DevTools console; MAIN world logs appear in the page console. Use `chrome://extensions` to inspect the service worker.

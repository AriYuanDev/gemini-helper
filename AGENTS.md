# Repository Guidelines

## Project Structure & Module Organization
- `manifest.json` defines MV3 wiring, permissions, and rule resources; update it before adding new entry points.
- Core runtime files sit beside it: `background.js` (service worker + notifications), `injector.js` (content world UI/timeline), `scroll-blocker.js` (MAIN world overrides), and `constants.js` for shared enums.
- UI layers stay flat: `options.html/js`, `sidepanel.html/js`, `injector.css`, and PNG assets inside `icons/`; `lib/markdown-it.min.js` is the sole vendored dependency and should remain untouched unless upstream updates.
- Network overrides live in `rules.json`, so track each rule ID in reviews to keep declarativeNetRequest changes auditable.

## Build, Test, and Development Commands
- `web-ext lint --source-dir .` validates the manifest, permissions, and CSP declarations before requesting review.
- `web-ext run --target=chromium --source-dir .` launches a clean profile for debugging content scripts.
- `zip -r dist/gemini-helper.zip manifest.json *.js *.html *.css icons lib rules.json` creates the upload bundle; inspect the archive to avoid shipping local notes.

## Coding Style & Naming Conventions
- Use 4-space indentation, semicolons, and `const`/`let` (see `background.js`); avoid `var` and implicit globals.
- Keep shared constants in SCREAMING_SNAKE (`G_CONSTANTS`, `G_ACTIONS`), helpers in lowerCamelCase, and DOM IDs/Data attributes prefixed `gemini-helper-` to avoid clashing with Gemini.
- Scope CSS selectors to injected containers and order imports so `injector.css` remains the only stylesheet Chrome auto-loads.

## Testing Guidelines
- Load the unpacked extension via `chrome://extensions`, toggle each option, and confirm notifications, timeline jumps, scroll blocking, and side panel refresh still behave on https://gemini.google.com.
- Use DevTools per world: the “Isolated world” console surfaces `injector.js` logs, while the page console shows `scroll-blocker.js` overrides; verify the Visibility API restores when the toggle is off.
- When touching networking code, watch the Network tab for `batchexecute`/`StreamGenerate` responses and confirm notifications only fire after real completions.

## Commit & Pull Request Guidelines
- Follow the existing Conventional Commit pattern (`type(scope): summary`) as seen in `git log` (`fix(core): …`, `docs: …`).
- Reference related issues or release tickets, describe manual tests, and attach screenshots or screen recordings for UI changes (Options panel, timeline, side panel).
- Call out any permission, `rules.json`, or service-worker adjustments explicitly so reviewers can double-check Chrome policies.

## Security & Configuration Tips
- Guard MAIN-world mutations (`scroll-blocker.js`) with flags from `G_SETTINGS` and avoid leaking objects onto `window`.
- Keep `rules.json` scoped to extension-initiated requests (`initiatorSchemes`) whenever you broaden CSP or X-Frame exemptions, and document why in the PR description.

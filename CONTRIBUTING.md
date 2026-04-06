# Contributing

Thanks for contributing to Gemini Helper.

## Development Setup

1. Clone the repository.
2. Open Chrome at `chrome://extensions/`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository root.

## Before Opening a Pull Request

- Keep changes focused on one purpose.
- Update `README.md`, `TESTING.md`, or other user-facing docs when behavior or maintenance expectations change.
- Run `web-ext lint --source-dir .` if `web-ext` is available in your environment.
- Run the manual regression checklist in `TESTING.md`.

## Test Status

This repository currently relies on manual regression checks.

- `TESTING.md` is the primary post-change checklist.
- No dedicated smoke-test script is included today.
- No automated browser test harness is included today.

## Pull Request Guidelines

- Use clear Conventional Commit style summaries when practical.
- Describe the user-visible impact and the risk area.
- Call out permission, manifest, `rules.json`, or service-worker changes explicitly.
- Include screenshots or short recordings for visible UI changes when relevant.

## Scope Notes

- Keep injected DOM IDs and data attributes namespaced with `gemini-helper-`.
- Avoid broad permission changes unless they are necessary and documented.
- Do not modify vendored code in `lib/` unless you are intentionally updating it.

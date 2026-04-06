# Testing Guide

## Automated Smoke Check

- Run `node scripts/smoke-test.mjs`.
- The smoke check wraps `web-ext lint` and classifies findings for this Chrome-only MV3 extension.
- Firefox-only compatibility findings are reported but do not fail the smoke check.
- Any new actionable lint finding fails the smoke check.

## Setup
- Load the unpacked extension in `chrome://extensions`.
- Open a fresh tab at `https://gemini.google.com/app`.
- Keep the extension Options page and the Side Panel available.

## Core flows
- **Scroll blocker on/off**: Toggle `Block automatic scrolling` in Options and confirm existing Gemini tabs react immediately.
- **Visibility restore**: Turn scroll blocking off, background the tab, and confirm the page behaves normally without forced visible-state overrides.
- **Jump to bottom**: Use the floating jump button and confirm it scrolls to the latest message without breaking manual scrolling.
- **Timeline**: Send prompts, confirm both user/model items appear in order, and clicking an item jumps to the right message.

## Notifications
- **Background success**: Start a Gemini response, switch to another tab/window, and confirm a notification appears only after a real completion.
- **Foreground suppression**: Keep Gemini focused during completion and confirm no desktop notification appears.
- **Failure path**: Trigger a failed generation if possible and confirm only the failure notification appears.

## Default mode
- **Initial apply**: Set `Default mode` to `Fast`, `Thinking`, or `Pro`, reload Gemini, and confirm the mode auto-selects.
- **Live change**: Change `Default mode` while Gemini is already open and confirm the new mode is applied without reloading.
- **Disable path**: Set `Default mode` back to `Off` and confirm no further auto-switching happens on navigation.

## Persistence
- **Settings survive reload**: Change the toggles and default mode, reload the extension from `chrome://extensions`, and confirm values stay unchanged.
- **Settings survive service worker restart**: Stop/restart the service worker in extension details and confirm saved values are still respected.

## Side panel
- Open the side panel via the extension action and confirm Gemini loads.
- Click the refresh button and confirm the iframe reloads cleanly.
- Re-check scroll blocker, notifications, and default mode inside the side panel context.

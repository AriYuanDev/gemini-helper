/**
 * Gemini Helper - Options script
 */

(function () {
    'use strict';

    const scrollToggle = document.getElementById('scrollToggle');
    const notificationToggle = document.getElementById('notificationToggle');
    const defaultModeSelect = document.getElementById('defaultModeSelect');

    // Load state
    function loadState() {
        chrome.storage.local.get([G_SETTINGS.SCROLL_ENABLED, G_SETTINGS.NOTIFY_ENABLED, G_SETTINGS.DEFAULT_MODE], (result) => {
            if (scrollToggle) scrollToggle.checked = result[G_SETTINGS.SCROLL_ENABLED] !== false;
            if (notificationToggle) notificationToggle.checked = result[G_SETTINGS.NOTIFY_ENABLED] !== false;
            if (defaultModeSelect) defaultModeSelect.value = result[G_SETTINGS.DEFAULT_MODE] || 'disabled';
        });

        // Dynamically set version label
        const versionEl = document.getElementById('version-display');
        if (versionEl) {
            versionEl.textContent = `Version ${chrome.runtime.getManifest().version}`;
        }
    }

    // Broadcast message to all Gemini tabs
    async function sendToGeminiTabs(message) {
        const tabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
        for (const tab of tabs) {
            try {
                await chrome.tabs.sendMessage(tab.id, message);
            } catch (e) { /* ignore */ }
        }
    }

    // Persist scroll-blocker state
    async function saveScrollState(enabled) {
        await chrome.storage.local.set({ [G_SETTINGS.SCROLL_ENABLED]: enabled });
        await sendToGeminiTabs({ action: G_ACTIONS.TOGGLE_SCROLL, enabled });
    }

    // Persist notification state
    async function saveNotificationState(enabled) {
        await chrome.storage.local.set({ [G_SETTINGS.NOTIFY_ENABLED]: enabled });
    }

    // Event listeners
    if (scrollToggle) scrollToggle.addEventListener('change', (e) => saveScrollState(e.target.checked));
    if (notificationToggle) notificationToggle.addEventListener('change', (e) => saveNotificationState(e.target.checked));
    if (defaultModeSelect) defaultModeSelect.addEventListener('change', (e) => {
        chrome.storage.local.set({ [G_SETTINGS.DEFAULT_MODE]: e.target.value });
    });

    // Init
    loadState();
})();

/**
 * Gemini 助手 - Popup 脚本
 */

(function () {
    'use strict';

    const scrollToggle = document.getElementById('scrollToggle');
    const notificationToggle = document.getElementById('notificationToggle');

    // 加载状态
    function loadState() {
        chrome.storage.local.get(['scrollBlockerEnabled', 'notificationEnabled'], (result) => {
            scrollToggle.checked = result.scrollBlockerEnabled !== false;
            notificationToggle.checked = result.notificationEnabled !== false;
        });
    }

    // 保存并同步滚动拦截状态
    async function saveScrollState(enabled) {
        await chrome.storage.local.set({ scrollBlockerEnabled: enabled });

        const tabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
        for (const tab of tabs) {
            try {
                await chrome.tabs.sendMessage(tab.id, { action: 'toggleScroll', enabled });
            } catch (e) { /* ignore */ }
        }
    }

    // 保存通知状态
    function saveNotificationState(enabled) {
        chrome.storage.local.set({ notificationEnabled: enabled });
    }

    // 事件监听
    scrollToggle.addEventListener('change', (e) => saveScrollState(e.target.checked));
    notificationToggle.addEventListener('change', (e) => saveNotificationState(e.target.checked));

    // 初始化
    loadState();
})();

/**
 * Gemini 助手 - Options 脚本
 */

(function () {
    'use strict';

    const scrollToggle = document.getElementById('scrollToggle');
    const notificationToggle = document.getElementById('notificationToggle');
    const myStuffToggle = document.getElementById('myStuffToggle');

    // 加载状态
    function loadState() {
        chrome.storage.local.get(['scrollBlockerEnabled', 'notificationEnabled', 'myStuffHideEnabled'], (result) => {
            if (scrollToggle) scrollToggle.checked = result.scrollBlockerEnabled !== false;
            if (notificationToggle) notificationToggle.checked = result.notificationEnabled !== false;
            if (myStuffToggle) myStuffToggle.checked = result.myStuffHideEnabled !== false;
        });
    }

    // 发送消息到所有 Gemini 标签页
    async function sendToGeminiTabs(message) {
        const tabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
        for (const tab of tabs) {
            try {
                await chrome.tabs.sendMessage(tab.id, message);
            } catch (e) { /* ignore */ }
        }
    }

    // 保存滚动拦截状态
    async function saveScrollState(enabled) {
        await chrome.storage.local.set({ scrollBlockerEnabled: enabled });
        await sendToGeminiTabs({ action: 'toggleScroll', enabled });
    }

    // 保存通知状态
    async function saveNotificationState(enabled) {
        await chrome.storage.local.set({ notificationEnabled: enabled });
        await sendToGeminiTabs({ action: 'toggleNotification', enabled });
    }

    // 保存 My Stuff 隐藏状态
    async function saveMyStuffState(enabled) {
        await chrome.storage.local.set({ myStuffHideEnabled: enabled });
        await sendToGeminiTabs({ action: 'toggleMyStuffHide', enabled });
    }

    // 事件监听
    if (scrollToggle) scrollToggle.addEventListener('change', (e) => saveScrollState(e.target.checked));
    if (notificationToggle) notificationToggle.addEventListener('change', (e) => saveNotificationState(e.target.checked));
    if (myStuffToggle) myStuffToggle.addEventListener('change', (e) => saveMyStuffState(e.target.checked));

    // 初始化
    loadState();
})();

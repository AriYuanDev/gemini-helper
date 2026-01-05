/**
 * Gemini 助手 - Popup 脚本
 */

(function () {
    'use strict';

    const scrollToggle = document.getElementById('scrollToggle');
    const notificationToggle = document.getElementById('notificationToggle');
    const myStuffToggle = document.getElementById('myStuffToggle');

    // 加载状态
    function loadState() {
        chrome.storage.local.get(['scrollBlockerEnabled', 'notificationEnabled', 'myStuffHideEnabled'], (result) => {
            scrollToggle.checked = result.scrollBlockerEnabled !== false;
            notificationToggle.checked = result.notificationEnabled !== false;
            myStuffToggle.checked = result.myStuffHideEnabled !== false;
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
    scrollToggle.addEventListener('change', (e) => saveScrollState(e.target.checked));
    notificationToggle.addEventListener('change', (e) => saveNotificationState(e.target.checked));
    myStuffToggle.addEventListener('change', (e) => saveMyStuffState(e.target.checked));

    // 打开侧边栏逻辑
    const openSidePanelBtn = document.getElementById('openSidePanel');
    if (openSidePanelBtn) {
        openSidePanelBtn.addEventListener('click', () => {
            // 需要 Chrome 116+ 且必须在用户手势下调用
            if (chrome.sidePanel && chrome.sidePanel.open) {
                chrome.windows.getCurrent({ populate: false }, (window) => {
                    chrome.sidePanel.open({ windowId: window.id });
                    window.close(); // 关闭 popup
                });
            } else {
                alert('您的浏览器版本不支持侧边栏 API (需 Chrome 116+)');
            }
        });
    }



    // 初始化
    loadState();
})();

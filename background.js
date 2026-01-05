/**
 * Gemini 助手 - Service Worker
 * 
 * 功能：
 * 1. 处理桌面通知
 * 2. 管理扩展状态
 */

// ==================== 通知配置 ====================

const NOTIFICATION_CONFIG = {
    success: { title: 'Gemini 生成完毕 ✨', iconUrl: 'icons/icon128.png' },
    error: { title: 'Gemini 生成失败 ⚠️', iconUrl: 'icons/icon128.png' }
};

const notificationUrlMap = new Map();

// ==================== 消息处理 ====================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'showNotification') {
        const config = NOTIFICATION_CONFIG[message.type] || NOTIFICATION_CONFIG.success;
        const notificationId = `gemini-${Date.now()}`;

        chrome.notifications.create(notificationId, {
            type: 'basic',
            iconUrl: config.iconUrl,
            title: config.title,
            message: message.message || '回复已生成',
            priority: 2
        }, (id) => {
            if (message.url) notificationUrlMap.set(id, message.url);
            sendResponse({ success: true, notificationId: id });
        });

        return true;
    }

    if (message.action === 'getStatus') {
        chrome.storage.local.get(['scrollBlockerEnabled', 'notificationEnabled'], (result) => {
            sendResponse({
                scrollBlockerEnabled: result.scrollBlockerEnabled !== false,
                notificationEnabled: result.notificationEnabled !== false
            });
        });
        return true;
    }
});

// ==================== 通知点击处理 ====================

chrome.notifications.onClicked.addListener((notificationId) => {
    const url = notificationUrlMap.get(notificationId);

    chrome.tabs.query({ url: 'https://gemini.google.com/*' }, (tabs) => {
        if (tabs.length > 0) {
            const tab = tabs.find(t => t.url === url) || tabs[0];
            chrome.tabs.update(tab.id, { active: true });
            chrome.windows.update(tab.windowId, { focused: true });
        } else if (url) {
            chrome.tabs.create({ url });
        }
    });

    chrome.notifications.clear(notificationId);
    notificationUrlMap.delete(notificationId);
});

chrome.notifications.onClosed.addListener((notificationId) => {
    notificationUrlMap.delete(notificationId);
});

// ==================== 安装事件 ====================

chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.set({
        scrollBlockerEnabled: true,
        notificationEnabled: true,
        myStuffHideEnabled: true
    });
    console.log('[Gemini 助手] 扩展已安装，默认设置已初始化');
});

console.log('[Gemini 助手] Service Worker 已启动');

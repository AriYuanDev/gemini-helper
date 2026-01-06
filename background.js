/**
 * Gemini 助手 - Service Worker
 * 
 * 功能：
 * 1. 处理桌面通知
 * 2. 管理扩展状态
 * 3. 通过 webRequest 监听 API 请求完成 (后台可靠检测)
 */

// ==================== 通知配置 ====================

const NOTIFICATION_CONFIG = {
    success: { title: 'Gemini 生成完毕 ✨', iconUrl: 'icons/logo128.png' },
    error: { title: 'Gemini 生成失败 ⚠️', iconUrl: 'icons/logo128.png' }
};

const notificationUrlMap = new Map();

// ==================== webRequest 网络监听 (后台可靠检测) ====================

// 追踪正在进行的请求
const ongoingRequests = new Map(); // requestId -> { tabId, startTime }

// 监听请求开始
chrome.webRequest.onBeforeRequest.addListener(
    (details) => {
        // 只追踪 POST 请求 (生成请求通常是 POST)
        if (details.method === 'POST' && details.tabId > 0) {
            ongoingRequests.set(details.requestId, {
                tabId: details.tabId,
                startTime: Date.now(),
                url: details.url
            });
            console.log('[Gemini 助手] 检测到 API 请求开始:', details.requestId);
        }
    },
    { urls: ['*://alkalimakersuite-pa.clients6.google.com/*', '*://gemini.google.com/*'] },
    []
);

// 监听请求完成 - 这是关键！
chrome.webRequest.onCompleted.addListener(
    async (details) => {
        const request = ongoingRequests.get(details.requestId);
        if (request) {
            const duration = Date.now() - request.startTime;
            ongoingRequests.delete(details.requestId);

            // 只有持续超过 2 秒的请求才可能是生成请求
            // 且必须在 batchexecute 或 stream 路径下
            const isGenRequest = details.url.includes('batchexecute') || details.url.includes('StreamGenerate');

            if (isGenRequest && duration > 2000) {
                console.log('[Gemini 助手] API 请求完成:', details.requestId, '耗时:', duration, 'ms');

                // 获取标签页状态
                try {
                    const tab = await chrome.tabs.get(request.tabId);

                    // 关键修复：
                    // 1. 检查是否为 Gemini 页面
                    // 2. 检查 Tab 是否在后台 (active=false 或 window 不 focused)
                    if (tab && tab.url && tab.url.includes('gemini.google.com')) {
                        const window = await chrome.windows.get(tab.windowId);

                        // 如果 Tab 是当前激活的，且窗口也是激活的，则**不发送**通知
                        // 用户正在看着页面，不需要通知
                        if (tab.active && window.focused) {
                            console.log('[Gemini 助手] 页面在前台，跳过通知');
                        } else {
                            showNotification('success', '回复已生成', tab.url);
                        }
                    }
                } catch (e) {
                    // Tab 可能已关闭
                    console.log('[Gemini 助手] 获取 Tab 信息失败:', e);
                }
            }
        }
    },
    { urls: ['*://alkalimakersuite-pa.clients6.google.com/*', '*://gemini.google.com/*'] },
    []
);

// 监听请求错误
chrome.webRequest.onErrorOccurred.addListener(
    (details) => {
        const request = ongoingRequests.get(details.requestId);
        if (request) {
            ongoingRequests.delete(details.requestId);
            console.log('[Gemini 助手] API 请求失败:', details.error);
        }
    },
    { urls: ['*://alkalimakersuite-pa.clients6.google.com/*', '*://gemini.google.com/*'] },
    []
);

// ==================== 消息处理 ====================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // 1. 显示通知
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

    // 2. 状态查询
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

// ==================== 辅助函数 ====================

function showNotification(type, message, url) {
    const config = NOTIFICATION_CONFIG[type] || NOTIFICATION_CONFIG.success;
    const notificationId = `gemini-${Date.now()}`;

    chrome.notifications.create(notificationId, {
        type: 'basic',
        iconUrl: config.iconUrl,
        title: config.title,
        message: message,
        priority: 2
    }, (id) => {
        if (url) notificationUrlMap.set(id, url);
    });
}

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

// ==================== 侧边栏行为 ====================

// 设置点击图标直接打开侧边栏 (Chrome 116+)
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
        .catch((error) => console.error('[Gemini 助手] setPanelBehavior error:', error));
}

// 后备方案：兼容旧版本或某些情况
chrome.action.onClicked.addListener((tab) => {
    if (chrome.sidePanel && chrome.sidePanel.open) {
        chrome.sidePanel.open({ windowId: tab.windowId })
            .catch((error) => console.error('[Gemini 助手] sidePanel.open error:', error));
    }
});

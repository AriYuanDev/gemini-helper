/**
 * Gemini 助手 - Service Worker
 * 
 * 功能：
 * 1. 处理桌面通知
 * 2. 管理扩展状态
 * 3. 通过 webRequest 监听 API 请求完成 (后台可靠检测)
 */

importScripts('constants.js');

// ==================== 通知配置 ====================

const NOTIFICATION_CONFIG = {
    success: { title: 'Gemini 生成完毕 ✨', iconUrl: 'icons/logo128.png' },
    error: { title: 'Gemini 生成失败 ⚠️', iconUrl: 'icons/logo128.png' }
};

const notificationUrlMap = new Map();
const tabGenState = new Map(); // tabId -> { state: 'generating'|'idle', lastStartTime }
const GEN_STATE_TTL = 5 * 60 * 1000; // 5 minutes

// ==================== webRequest 网络监听 (后台可靠检测) ====================

// 追踪正在进行的请求
const ongoingRequests = new Map(); // requestId -> { tabId, startTime }
const REQUEST_CLEANUP_THRESHOLD = 5 * 60 * 1000; // 5 分钟超时清理

// 定期清理陈旧请求，防止内存泄漏
setInterval(() => {
    const now = Date.now();
    let cleanupCount = 0;
    for (const [requestId, request] of ongoingRequests.entries()) {
        if (now - request.startTime > REQUEST_CLEANUP_THRESHOLD) {
            ongoingRequests.delete(requestId);
            cleanupCount++;
        }
    }

    // 清理过期的 tabGenState 条目 (使用 2 倍 TTL 作为宽限期)
    let genStateCleanupCount = 0;
    for (const [tabId, state] of tabGenState.entries()) {
        if (now - state.lastStartTime > GEN_STATE_TTL * 2) {
            tabGenState.delete(tabId);
            genStateCleanupCount++;
        }
    }

    if (cleanupCount > 0 || genStateCleanupCount > 0) {
        console.log(`[Gemini 助手] 内存管理：已清理 ${cleanupCount} 条请求记录, ${genStateCleanupCount} 条生成状态记录`);
    }
}, 60 * 1000); // 每分钟检查一次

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

            // 只有持续超过阈值的请求才可能是生成请求
            // 且必须在 batchexecute 或 stream 路径下
            const isGenRequest = details.url.includes('batchexecute') || details.url.includes('StreamGenerate');

            const gate = tabGenState.get(request.tabId);
            const gateValid = gate && gate.state === 'generating' && (Date.now() - gate.lastStartTime <= GEN_STATE_TTL);

            if (isGenRequest && duration > (G_CONSTANTS.GEN_DURATION_THRESHOLD || 1000) && gateValid) {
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

                // Mark as idle after successful notification gate pass
                tabGenState.set(request.tabId, { state: 'idle', lastStartTime: gate.lastStartTime });
            }
        }
    },
    { urls: ['*://alkalimakersuite-pa.clients6.google.com/*', '*://gemini.google.com/*'] },
    []
);

// 监听请求错误
chrome.webRequest.onErrorOccurred.addListener(
    async (details) => {
        const request = ongoingRequests.get(details.requestId);
        if (request) {
            const duration = Date.now() - request.startTime;
            ongoingRequests.delete(details.requestId);
            console.log('[Gemini 助手] API 请求失败:', details.error);

            const isGenRequest = details.url.includes('batchexecute') || details.url.includes('StreamGenerate');
            const gate = tabGenState.get(request.tabId);
            const gateValid = gate && gate.state === 'generating' && (Date.now() - gate.lastStartTime <= GEN_STATE_TTL);

            if (isGenRequest && duration > (G_CONSTANTS.GEN_DURATION_THRESHOLD || 1000) && gateValid) {
                try {
                    const tab = await chrome.tabs.get(request.tabId);
                    if (tab && tab.url && tab.url.includes('gemini.google.com')) {
                        const window = await chrome.windows.get(tab.windowId);
                        if (tab.active && window.focused) {
                            console.log('[Gemini 助手] 页面在前台，跳过失败通知');
                        } else {
                            showNotification('error', '生成失败', tab.url);
                        }
                    }
                } catch (e) {
                    console.log('[Gemini 助手] 获取 Tab 信息失败:', e);
                }

                tabGenState.set(request.tabId, { state: 'idle', lastStartTime: gate.lastStartTime });
            }
        }
    },
    { urls: ['*://alkalimakersuite-pa.clients6.google.com/*', '*://gemini.google.com/*'] },
    []
);

// ==================== 消息处理 ====================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // 1. 显示通知
    if (message.action === G_ACTIONS.SHOW_NOTIFY) {
        chrome.storage.local.get([G_SETTINGS.NOTIFY_ENABLED], (result) => {
            const notifyEnabled = result[G_SETTINGS.NOTIFY_ENABLED] !== false;
            if (!notifyEnabled) {
                sendResponse({ success: false, skipped: true });
                return;
            }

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
        });
        return true; // async response
    }

    // 2. 状态查询
    if (message.action === G_ACTIONS.GET_STATUS) {
        chrome.storage.local.get([G_SETTINGS.SCROLL_ENABLED, G_SETTINGS.NOTIFY_ENABLED], (result) => {
            sendResponse({
                [G_SETTINGS.SCROLL_ENABLED]: result[G_SETTINGS.SCROLL_ENABLED] !== false,
                [G_SETTINGS.NOTIFY_ENABLED]: result[G_SETTINGS.NOTIFY_ENABLED] !== false
            });
        });
        return true;
    }

    // 3. 时间轴更新 (由 Side Panel 接收，此处仅做兜底防止由于没有任何监听者而报错)
    if (message.action === G_ACTIONS.TIMELINE_UPDATE) {
        sendResponse({ success: true });
        return true;
    }

    // 4. 生成状态门禁
    if (message.action === G_ACTIONS.GEN_STARTED) {
        const tabId = sender?.tab?.id;
        if (typeof tabId === 'number') {
            tabGenState.set(tabId, { state: 'generating', lastStartTime: Date.now() });
        }
        sendResponse({ success: true });
        return true;
    }
    if (message.action === G_ACTIONS.GEN_FINISHED) {
        const tabId = sender?.tab?.id;
        if (typeof tabId === 'number') {
            const existing = tabGenState.get(tabId);
            tabGenState.set(tabId, {
                state: 'idle',
                lastStartTime: existing?.lastStartTime || Date.now()
            });
        }
        sendResponse({ success: true });
        return true;
    }
});

// ==================== 辅助函数 ====================

function showNotification(type, message, url) {
    chrome.storage.local.get([G_SETTINGS.NOTIFY_ENABLED], (result) => {
        const notifyEnabled = result[G_SETTINGS.NOTIFY_ENABLED] !== false;
        if (!notifyEnabled) return;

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

chrome.tabs.onRemoved.addListener((tabId) => {
    tabGenState.delete(tabId);
});

// ==================== 安装事件 ====================

chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.set({
        [G_SETTINGS.SCROLL_ENABLED]: true,
        [G_SETTINGS.NOTIFY_ENABLED]: true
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

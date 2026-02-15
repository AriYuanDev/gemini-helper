/**
 * Gemini Helper - Service Worker
 *
 * Responsibilities:
 * 1. Handle desktop notifications
 * 2. Manage extension state
 * 3. Detect Gemini API completions via webRequest (reliable background signal)
 */

importScripts('constants.js');

// ==================== Notification Config ====================

const NOTIFICATION_CONFIG = {
    success: { title: 'Gemini Reply Ready ✨', iconUrl: 'icons/logo128.png' },
    error: { title: 'Gemini Reply Failed ⚠️', iconUrl: 'icons/logo128.png' }
};

const notificationUrlMap = new Map();
const tabGenState = new Map(); // tabId -> { state: 'generating'|'idle', lastStartTime }
const GEN_STATE_TTL = 5 * 60 * 1000; // 5 minutes

// ==================== webRequest listeners (background detection) ====================

// Track ongoing requests
const ongoingRequests = new Map(); // requestId -> { tabId, startTime }
const REQUEST_CLEANUP_THRESHOLD = 5 * 60 * 1000; // 5-minute cleanup

// Periodically clean stale entries to avoid leaks
setInterval(() => {
    const now = Date.now();
    let cleanupCount = 0;
    for (const [requestId, request] of ongoingRequests.entries()) {
        if (now - request.startTime > REQUEST_CLEANUP_THRESHOLD) {
            ongoingRequests.delete(requestId);
            cleanupCount++;
        }
    }

    // Remove expired tabGenState entries (2x TTL grace)
    let genStateCleanupCount = 0;
    for (const [tabId, state] of tabGenState.entries()) {
        if (now - state.lastStartTime > GEN_STATE_TTL * 2) {
            tabGenState.delete(tabId);
            genStateCleanupCount++;
        }
    }

    if (cleanupCount > 0 || genStateCleanupCount > 0) {
        console.log(`[Gemini Helper] Memory GC: cleaned ${cleanupCount} requests, ${genStateCleanupCount} gen states`);
    }
}, 60 * 1000); // check every minute

// Listen for request start
chrome.webRequest.onBeforeRequest.addListener(
    (details) => {
        // Only follow POST requests (generations are POST)
        if (details.method === 'POST' && details.tabId > 0) {
            ongoingRequests.set(details.requestId, {
                tabId: details.tabId,
                startTime: Date.now(),
                url: details.url
            });
            console.log('[Gemini Helper] API request started:', details.requestId);
        }
    },
    { urls: ['*://alkalimakersuite-pa.clients6.google.com/*', '*://gemini.google.com/*'] },
    []
);

// Listen for request completion (primary signal)
chrome.webRequest.onCompleted.addListener(
    async (details) => {
        const request = ongoingRequests.get(details.requestId);
        if (request) {
            const duration = Date.now() - request.startTime;
            ongoingRequests.delete(details.requestId);

            // Only long-running requests against batchexecute or stream endpoints qualify
            const isGenRequest = details.url.includes('batchexecute') || details.url.includes('StreamGenerate');

            const gate = tabGenState.get(request.tabId);
            const gateValid = gate && gate.state === 'generating' && (Date.now() - gate.lastStartTime <= GEN_STATE_TTL);

            if (isGenRequest && duration > (G_CONSTANTS.GEN_DURATION_THRESHOLD || 1000) && gateValid) {
                console.log('[Gemini Helper] API request completed:', details.requestId, 'duration:', duration, 'ms');

                // Fetch current tab info
                try {
                    const tab = await chrome.tabs.get(request.tabId);

                    // Ensure this is a Gemini page and the tab is backgrounded
                    if (tab && tab.url && tab.url.includes('gemini.google.com')) {
                        const window = await chrome.windows.get(tab.windowId);

                        // Skip notifications when the tab/window is already active
                        if (tab.active && window.focused) {
                            console.log('[Gemini Helper] Page foreground, skip notification');
                        } else {
                            showNotification('success', 'Reply generated', tab.url);
                        }
                    }
                } catch (e) {
                    // Tab might have closed
                    console.log('[Gemini Helper] Failed to get tab info:', e);
                }

                // Mark as idle after successful notification gate pass
                tabGenState.set(request.tabId, { state: 'idle', lastStartTime: gate.lastStartTime });
            }
        }
    },
    { urls: ['*://alkalimakersuite-pa.clients6.google.com/*', '*://gemini.google.com/*'] },
    []
);

// Listen for request errors
chrome.webRequest.onErrorOccurred.addListener(
    async (details) => {
        const request = ongoingRequests.get(details.requestId);
        if (request) {
            const duration = Date.now() - request.startTime;
            ongoingRequests.delete(details.requestId);
            console.log('[Gemini Helper] API request failed:', details.error);

            const isGenRequest = details.url.includes('batchexecute') || details.url.includes('StreamGenerate');
            const gate = tabGenState.get(request.tabId);
            const gateValid = gate && gate.state === 'generating' && (Date.now() - gate.lastStartTime <= GEN_STATE_TTL);

            if (isGenRequest && duration > (G_CONSTANTS.GEN_DURATION_THRESHOLD || 1000) && gateValid) {
                try {
                    const tab = await chrome.tabs.get(request.tabId);
                    if (tab && tab.url && tab.url.includes('gemini.google.com')) {
                        const window = await chrome.windows.get(tab.windowId);
                        if (tab.active && window.focused) {
                            console.log('[Gemini Helper] Page foreground, skip failure notification');
                        } else {
                            showNotification('error', 'Generation failed', tab.url);
                        }
                    }
                } catch (e) {
                    console.log('[Gemini Helper] Failed to get tab info:', e);
                }

                tabGenState.set(request.tabId, { state: 'idle', lastStartTime: gate.lastStartTime });
            }
        }
    },
    { urls: ['*://alkalimakersuite-pa.clients6.google.com/*', '*://gemini.google.com/*'] },
    []
);

// ==================== Message Handling ====================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // 1. Show notification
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
                message: message.message || 'Reply generated',
                priority: 2
            }, (id) => {
                if (message.url) notificationUrlMap.set(id, message.url);
                sendResponse({ success: true, notificationId: id });
            });
        });
        return true; // async response
    }

    // 2. Status query
    if (message.action === G_ACTIONS.GET_STATUS) {
        chrome.storage.local.get([G_SETTINGS.SCROLL_ENABLED, G_SETTINGS.NOTIFY_ENABLED], (result) => {
            sendResponse({
                [G_SETTINGS.SCROLL_ENABLED]: result[G_SETTINGS.SCROLL_ENABLED] !== false,
                [G_SETTINGS.NOTIFY_ENABLED]: result[G_SETTINGS.NOTIFY_ENABLED] !== false
            });
        });
        return true;
    }

    // 3. Timeline update (respond to avoid errors if no listeners)
    if (message.action === G_ACTIONS.TIMELINE_UPDATE) {
        sendResponse({ success: true });
        return true;
    }

    // 4. Generation gating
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

// ==================== Helpers ====================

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

// ==================== Notification Click Handling ====================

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

// ==================== Install Events ====================

chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.set({
        [G_SETTINGS.SCROLL_ENABLED]: true,
        [G_SETTINGS.NOTIFY_ENABLED]: true
    });
    console.log('[Gemini Helper] Extension installed, default settings initialized');
});

console.log('[Gemini Helper] Service Worker started');

// ==================== Side Panel Behavior ====================

// Configure action icon to open side panel directly (Chrome 116+)
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
        .catch((error) => console.error('[Gemini Helper] setPanelBehavior error:', error));
}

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
const tabGenState = new Map(); // tabId:frameId -> { state: 'generating'|'idle', lastStartTime }
const GEN_STATE_TTL = 5 * 60 * 1000; // 5 minutes
const GEMINI_REQUEST_URLS = ['*://alkalimakersuite-pa.clients6.google.com/*', '*://gemini.google.com/*'];

// ==================== webRequest listeners (background detection) ====================

// Track ongoing requests
const ongoingRequests = new Map(); // requestId -> { tabId, frameId, startTime }
const REQUEST_CLEANUP_THRESHOLD = 5 * 60 * 1000; // 5-minute cleanup

function isGenerationRequestUrl(url = '') {
    return url.includes('batchexecute') || url.includes('StreamGenerate');
}

function normalizeFrameId(frameId) {
    return typeof frameId === 'number' && frameId >= 0 ? frameId : 0;
}

function getFrameStateKey(tabId, frameId) {
    return `${tabId}:${normalizeFrameId(frameId)}`;
}

function getGenerationState(tabId, frameId) {
    return tabGenState.get(getFrameStateKey(tabId, frameId));
}

function setGenerationState(tabId, frameId, state, lastStartTime = Date.now()) {
    tabGenState.set(getFrameStateKey(tabId, frameId), { state, lastStartTime });
}

function clearGenerationStateForTab(tabId) {
    const prefix = `${tabId}:`;
    for (const key of tabGenState.keys()) {
        if (key.startsWith(prefix)) {
            tabGenState.delete(key);
        }
    }
}

function shouldNotifyForTrackedRequest(details, request) {
    const duration = Date.now() - request.startTime;
    const gate = getGenerationState(request.tabId, request.frameId);
    const lastStartTime = gate?.lastStartTime || request.startTime;
    const timingValid = Date.now() - lastStartTime <= GEN_STATE_TTL;

    return {
        duration,
        gate: gate || { state: 'generating', lastStartTime },
        shouldNotify: isGenerationRequestUrl(details.url) && duration > (G_CONSTANTS.GEN_DURATION_THRESHOLD || 1000) && timingValid
    };
}

async function getBackgroundGeminiTab(tabId) {
    try {
        const tab = await chrome.tabs.get(tabId);
        if (!tab?.url?.includes('gemini.google.com')) {
            return null;
        }

        const currentWindow = await chrome.windows.get(tab.windowId);
        if (tab.active && currentWindow.focused) {
            console.log('[Gemini Helper] Page foreground, skip notification');
            return null;
        }

        return tab;
    } catch (error) {
        console.log('[Gemini Helper] Failed to get tab info:', error);
        return null;
    }
}

function createNotification(type, message, url, sendResponse) {
    chrome.storage.local.get([G_SETTINGS.NOTIFY_ENABLED], (result) => {
        const notifyEnabled = result[G_SETTINGS.NOTIFY_ENABLED] !== false;
        if (!notifyEnabled) {
            if (sendResponse) sendResponse({ success: false, skipped: true });
            return;
        }

        const config = NOTIFICATION_CONFIG[type] || NOTIFICATION_CONFIG.success;
        const notificationId = `gemini-${Date.now()}`;

        chrome.notifications.create(notificationId, {
            type: 'basic',
            iconUrl: config.iconUrl,
            title: config.title,
            message,
            priority: 2
        }, (id) => {
            if (url) notificationUrlMap.set(id, url);
            if (sendResponse) sendResponse({ success: true, notificationId: id });
        });
    });
}

async function handleTrackedRequest(details, notificationType, notificationMessage, logLabel) {
    const request = ongoingRequests.get(details.requestId);
    if (!request) return;

    ongoingRequests.delete(details.requestId);

    const { duration, gate, shouldNotify } = shouldNotifyForTrackedRequest(details, request);
    if (!shouldNotify) return;

    console.log(`[Gemini Helper] API request ${logLabel}:`, details.requestId, 'duration:', duration, 'ms');

    const tab = await getBackgroundGeminiTab(request.tabId);
    if (tab) {
        createNotification(notificationType, notificationMessage, tab.url);
    }

    setGenerationState(request.tabId, request.frameId, 'idle', gate.lastStartTime);
}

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
        if (details.method === 'POST' && details.tabId > 0 && isGenerationRequestUrl(details.url)) {
            const frameId = normalizeFrameId(details.frameId);
            ongoingRequests.set(details.requestId, {
                tabId: details.tabId,
                frameId,
                startTime: Date.now(),
                url: details.url
            });
            setGenerationState(details.tabId, frameId, 'generating');
            console.log('[Gemini Helper] API request started:', details.requestId);
        }
    },
    { urls: GEMINI_REQUEST_URLS },
    []
);

// Listen for request completion (primary signal)
chrome.webRequest.onCompleted.addListener(
    (details) => handleTrackedRequest(details, 'success', 'Reply generated', 'completed'),
    { urls: GEMINI_REQUEST_URLS },
    []
);

// Listen for request errors
chrome.webRequest.onErrorOccurred.addListener(
    (details) => {
        console.log('[Gemini Helper] API request failed:', details.error);
        return handleTrackedRequest(details, 'error', 'Generation failed', 'failed');
    },
    { urls: GEMINI_REQUEST_URLS },
    []
);

// ==================== Message Handling ====================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Timeline update (respond to avoid errors if no listeners)
    if (message.action === G_ACTIONS.TIMELINE_UPDATE) {
        sendResponse({ success: true });
        return false;
    }

    // Generation gating
    if (message.action === G_ACTIONS.GEN_STARTED) {
        const tabId = sender?.tab?.id;
        if (typeof tabId === 'number') {
            setGenerationState(tabId, sender.frameId, 'generating');
        }
        sendResponse({ success: true });
        return false;
    }

    if (message.action === G_ACTIONS.GEN_FINISHED) {
        const tabId = sender?.tab?.id;
        if (typeof tabId === 'number') {
            const existing = getGenerationState(tabId, sender.frameId);
            setGenerationState(tabId, sender.frameId, 'idle', existing?.lastStartTime || Date.now());
        }
        sendResponse({ success: true });
        return false;
    }

    return false;
});

// ==================== Helpers ====================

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
    clearGenerationStateForTab(tabId);
});

// ==================== Install Events ====================

chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason !== 'install') {
        return;
    }

    chrome.storage.local.set({
        [G_SETTINGS.SCROLL_ENABLED]: true,
        [G_SETTINGS.NOTIFY_ENABLED]: true,
        [G_SETTINGS.DEFAULT_MODE]: 'disabled'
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

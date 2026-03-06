/**
 * Gemini Helper - scroll API interceptor
 *
 * Injected into the MAIN world to block Gemini's programmatic auto-scroll
 */

(function () {
    'use strict';

    // ==================== Config ====================

    const CONFIG = {
        ACTIVATION_DELAY: 2000,
        DEBUG: false  // Set to true for debugging
    };

    // ==================== State ====================

    const State = {
        blocked: true,
        pageReady: false,
        tempScrollTimer: null,
        smoothScrollIntervalId: null
    };

    function debugLog(...args) {
        if (CONFIG.DEBUG) console.log('[Gemini Helper]', ...args);
    }

    // ==================== Page Visibility override ====================

    let visibilityOverrideEnabled = false;
    let originalDocumentAddEventListener = null;
    let originalDocumentRemoveEventListener = null;
    const blockedVisibilityListeners = new WeakSet();

    function disableSmoothScroll() {
        if (!shouldBlock()) return;

        const chatHistory = document.querySelector('#chat-history, .chat-history-scroll-container');
        if (chatHistory && chatHistory.style.scrollBehavior !== 'auto') {
            chatHistory.style.scrollBehavior = 'auto';
            debugLog('Disabled CSS scroll-behavior');
        }
    }

    function startSmoothScrollMonitor() {
        if (State.smoothScrollIntervalId) return;

        disableSmoothScroll();
        State.smoothScrollIntervalId = setInterval(disableSmoothScroll, 1000);
    }

    function stopSmoothScrollMonitor() {
        if (!State.smoothScrollIntervalId) return;

        clearInterval(State.smoothScrollIntervalId);
        State.smoothScrollIntervalId = null;
    }

    function enableVisibilityOverride() {
        if (visibilityOverrideEnabled) return;

        Object.defineProperty(document, 'hidden', {
            configurable: true,
            get: () => false
        });

        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => 'visible'
        });

        originalDocumentAddEventListener = originalDocumentAddEventListener || Document.prototype.addEventListener;
        originalDocumentRemoveEventListener = originalDocumentRemoveEventListener || Document.prototype.removeEventListener;

        Document.prototype.addEventListener = function (type, listener, options) {
            if (this === document && type === 'visibilitychange' && listener && (typeof listener === 'function' || typeof listener.handleEvent === 'function')) {
                blockedVisibilityListeners.add(listener);
                debugLog('Blocked visibilitychange listener');
                return;
            }
            return originalDocumentAddEventListener.call(this, type, listener, options);
        };

        Document.prototype.removeEventListener = function (type, listener, options) {
            if (this === document && type === 'visibilitychange' && blockedVisibilityListeners.has(listener)) {
                blockedVisibilityListeners.delete(listener);
                return;
            }
            return originalDocumentRemoveEventListener.call(this, type, listener, options);
        };

        visibilityOverrideEnabled = true;
        console.log('[Gemini Helper] Page Visibility API overridden');
        startSmoothScrollMonitor();
    }

    function disableVisibilityOverride() {
        if (!visibilityOverrideEnabled) return;

        try {
            if (Object.prototype.hasOwnProperty.call(document, 'hidden')) {
                delete document.hidden;
            }
            if (Object.prototype.hasOwnProperty.call(document, 'visibilityState')) {
                delete document.visibilityState;
            }
        } catch (e) {
            debugLog('Failed to restore Visibility API', e);
        }

        if (originalDocumentAddEventListener) {
            Document.prototype.addEventListener = originalDocumentAddEventListener;
        }

        if (originalDocumentRemoveEventListener) {
            Document.prototype.removeEventListener = originalDocumentRemoveEventListener;
        }

        visibilityOverrideEnabled = false;
        console.log('[Gemini Helper] Page Visibility API restored');
        stopSmoothScrollMonitor();
    }

    // Note: User interaction detection has been removed.
    // User's manual scrolling (wheel, keyboard) doesn't call scrollIntoView/scrollTo APIs,
    // so blocking programmatic scrolling doesn't affect user's ability to scroll manually.

    // ==================== Scroll interception ====================

    function shouldBlock() {
        // Always block programmatic scrolling when enabled and page is ready
        // User's manual scrolling (wheel, keyboard) doesn't use these APIs, so it's not affected
        return State.pageReady && State.blocked;
    }

    function createOverride(originalMethod, name, isElementMethod = false) {
        return function (...args) {
            if (shouldBlock()) {
                debugLog(`Blocked ${name}`);
                return;
            }
            return originalMethod.apply(this, args);
        };
    }

    function overrideScrollMethods() {
        // Window methods
        const winMethods = ['scrollTo', 'scroll', 'scrollBy'];
        winMethods.forEach(method => {
            const original = window[method];
            window[method] = createOverride(original, `window.${method}`);
        });

        // Element methods
        const elMethods = ['scrollTo', 'scroll', 'scrollBy', 'scrollIntoView'];
        elMethods.forEach(method => {
            const original = Element.prototype[method];
            Element.prototype[method] = createOverride(original, `Element.${method}`, true);
        });

        // scrollTop Property
        const originalDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
        if (originalDescriptor?.set) {
            Object.defineProperty(Element.prototype, 'scrollTop', {
                get: originalDescriptor.get,
                set: function (value) {
                    if (shouldBlock()) {
                        debugLog(`Blocked scrollTop set`, value);
                        return;
                    }
                    originalDescriptor.set.call(this, value);
                },
                configurable: true
            });
        }

        // scrollLeft Property (for horizontal scrolling)
        const scrollLeftDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft');
        if (scrollLeftDescriptor?.set) {
            Object.defineProperty(Element.prototype, 'scrollLeft', {
                get: scrollLeftDescriptor.get,
                set: function (value) {
                    if (shouldBlock()) {
                        debugLog(`Blocked scrollLeft set`, value);
                        return;
                    }
                    scrollLeftDescriptor.set.call(this, value);
                },
                configurable: true
            });
        }

        // focus() method (implies scroll)
        const originalFocus = HTMLElement.prototype.focus;
        HTMLElement.prototype.focus = function (options) {
            if (shouldBlock()) {
                const newOpts = typeof options === 'object'
                    ? { ...options, preventScroll: true }
                    : { preventScroll: true };
                debugLog('Blocked focus scroll', this);
                return originalFocus.call(this, newOpts);
            }
            return originalFocus.call(this, options);
        };

    }

    // ==================== SPA navigation handling ====================

    function onHistoryChange() {
        if (!State.pageReady) return;
        debugLog('Navigation detected, pause blocking');
        State.pageReady = false;

        if (State.tempScrollTimer) clearTimeout(State.tempScrollTimer);
        State.tempScrollTimer = setTimeout(() => {
            State.pageReady = true;
            debugLog('Scroll blocking resumed');
        }, 2000);
    }

    function overrideHistoryAPI() {
        const pushState = history.pushState;
        const replaceState = history.replaceState;

        history.pushState = function (...args) {
            onHistoryChange();
            return pushState.apply(this, args);
        };

        history.replaceState = function (...args) {
            onHistoryChange();
            return replaceState.apply(this, args);
        };

        window.addEventListener('popstate', onHistoryChange);
    }

    // ==================== Messaging & init ====================

    function initMessaging() {
        window.addEventListener('message', (event) => {
            if (event.source !== window) return;
            if (event.data?.type === G_ACTIONS.MSG_SCROLL_TOGGLE) {
                State.blocked = event.data.enabled;
                if (event.data.enabled) {
                    enableVisibilityOverride();
                } else {
                    disableVisibilityOverride();
                }
                debugLog('Scroll blocking updated:', State.blocked);
            }
        });
    }

    function init() {
        enableVisibilityOverride();
        overrideScrollMethods();
        overrideHistoryAPI();
        initMessaging();

        setTimeout(() => {
            State.pageReady = true;
            debugLog('Scroll blocker ready');
        }, CONFIG.ACTIVATION_DELAY);

        console.log('[Gemini Helper] Scroll blocker loaded');

        // Expose state for debugging (only when DEBUG is enabled)
        if (CONFIG.DEBUG) {
            window.__geminiScrollState = State;
            window.__geminiScrollConfig = CONFIG;
        }
    }

    init();

})();

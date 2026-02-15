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
        tempScrollTimer: null  // Timer for SPA navigation delay
    };

    function debugLog(...args) {
        if (CONFIG.DEBUG) console.log('[Gemini Helper]', ...args);
    }

    // ==================== Page Visibility override ====================

    let visibilityOverrideEnabled = false;
    let originalAddEventListener = null;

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

        originalAddEventListener = originalAddEventListener || EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function (type, listener, options) {
            if (type === 'visibilitychange') {
                debugLog('Blocked visibilitychange listener');
            }
            return originalAddEventListener.call(this, type, listener, options);
        };

        visibilityOverrideEnabled = true;
        console.log('[Gemini Helper] Page Visibility API overridden');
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

        if (originalAddEventListener) {
            EventTarget.prototype.addEventListener = originalAddEventListener;
        }

        visibilityOverrideEnabled = false;
        console.log('[Gemini Helper] Page Visibility API restored');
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

        // Disable CSS scroll-behavior for chat container when blocking
        const disableSmoothScroll = () => {
            if (!shouldBlock()) return;
            const chatHistory = document.querySelector('#chat-history, .chat-history-scroll-container');
            if (chatHistory && chatHistory.style.scrollBehavior !== 'auto') {
                chatHistory.style.scrollBehavior = 'auto';
                debugLog('Disabled CSS scroll-behavior');
            }
        };

        // Run periodically to catch dynamically added elements
        setInterval(disableSmoothScroll, 1000);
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

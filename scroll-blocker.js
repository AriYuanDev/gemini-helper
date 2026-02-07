/**
 * Gemini 助手 - 滚动 API 拦截脚本
 * 
 * 注入到 MAIN world，阻止 Gemini 的自动滚动行为
 */

(function () {
    'use strict';

    // ==================== 配置 ====================

    const CONFIG = {
        ACTIVATION_DELAY: 2000,
        DEBUG: false  // Set to true for debugging
    };

    // ==================== 状态管理 ====================

    const State = {
        blocked: true,
        pageReady: false,
        tempScrollTimer: null  // Timer for SPA navigation delay
    };

    function debugLog(...args) {
        if (CONFIG.DEBUG) console.log('[Gemini 助手]', ...args);
    }

    // ==================== Page Visibility API 拦截 ====================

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
                debugLog('已拦截 visibilitychange 事件监听');
            }
            return originalAddEventListener.call(this, type, listener, options);
        };

        visibilityOverrideEnabled = true;
        console.log('[Gemini 助手] Page Visibility API 已覆盖');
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
            debugLog('恢复 Visibility API 失败', e);
        }

        if (originalAddEventListener) {
            EventTarget.prototype.addEventListener = originalAddEventListener;
        }

        visibilityOverrideEnabled = false;
        console.log('[Gemini 助手] Page Visibility API 已恢复');
    }

    // Note: User interaction detection has been removed.
    // User's manual scrolling (wheel, keyboard) doesn't call scrollIntoView/scrollTo APIs,
    // so blocking programmatic scrolling doesn't affect user's ability to scroll manually.

    // ==================== 滚动拦截逻辑 ====================

    function shouldBlock() {
        // Always block programmatic scrolling when enabled and page is ready
        // User's manual scrolling (wheel, keyboard) doesn't use these APIs, so it's not affected
        return State.pageReady && State.blocked;
    }

    function createOverride(originalMethod, name, isElementMethod = false) {
        return function (...args) {
            if (shouldBlock()) {
                debugLog(`已拦截 ${name}`);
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
                        debugLog(`已拦截 scrollTop 赋值`, value);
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
                        debugLog(`已拦截 scrollLeft 赋值`, value);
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
                debugLog('已拦截 focus 滚动', this);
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
                debugLog('已禁用 CSS scroll-behavior');
            }
        };

        // Run periodically to catch dynamically added elements
        setInterval(disableSmoothScroll, 1000);
    }

    // ==================== SPA 导航处理 ====================

    function onHistoryChange() {
        if (!State.pageReady) return;
        debugLog('检测到导航，暂停拦截');
        State.pageReady = false;

        if (State.tempScrollTimer) clearTimeout(State.tempScrollTimer);
        State.tempScrollTimer = setTimeout(() => {
            State.pageReady = true;
            debugLog('滚动拦截恢复');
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

    // ==================== 通信与初始化 ====================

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
                debugLog('滚动拦截状态更新:', State.blocked);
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
            debugLog('滚动拦截系统启动完毕');
        }, CONFIG.ACTIVATION_DELAY);

        console.log('[Gemini 助手] 滚动拦截脚本已加载');

        // Expose state for debugging (only when DEBUG is enabled)
        if (CONFIG.DEBUG) {
            window.__geminiScrollState = State;
            window.__geminiScrollConfig = CONFIG;
        }
    }

    init();

})();

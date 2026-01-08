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
        DEBUG: true
    };

    // ==================== 状态管理 ====================

    const State = {
        blocked: true,
        pageReady: false,
        userInteracting: false,
        interactionTimer: null,

        // 允许临时滚动的定时器
        tempScrollTimer: null
    };

    function debugLog(...args) {
        if (CONFIG.DEBUG) console.log('[Gemini 助手]', ...args);
    }

    // ==================== Page Visibility API 拦截 ====================

    function overrideVisibilityAPI() {
        // 始终声称页面可见，防止后台甚至前台非激活时的资源节流
        Object.defineProperty(document, 'hidden', {
            configurable: true,
            get: () => false
        });

        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => 'visible'
        });

        const originalAddEventListener = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function (type, listener, options) {
            if (type === 'visibilitychange') {
                debugLog('已拦截 visibilitychange 事件监听');
            }
            return originalAddEventListener.call(this, type, listener, options);
        };

        console.log('[Gemini 助手] Page Visibility API 已覆盖');
    }

    // ==================== 用户交互检测 ====================

    function handleUserInteraction(event) {
        // 1. 回车键强制结束交互状态
        if (event?.type === 'keydown' && event.key === 'Enter') {
            State.userInteracting = false;
            if (State.interactionTimer) clearTimeout(State.interactionTimer);
            // debugLog('Enter键 -> 强制清除交互状态');
            return;
        }

        // 2. 点击发送按钮 - 不视为导致滚动的“交互”
        if (event?.type === 'click' || event?.type === 'mousedown') {
            const btn = event.target.closest('button, [role="button"]');
            if (btn) {
                const label = (btn.getAttribute('aria-label') || '').toLowerCase();
                const title = (btn.getAttribute('title') || '').toLowerCase();
                const cls = String(btn.className).toLowerCase();

                if (['send', 'submit', '发送', '提交'].some(kw => label.includes(kw) || title.includes(kw) || cls.includes(kw))) {
                    State.userInteracting = false;
                    if (State.interactionTimer) clearTimeout(State.interactionTimer);
                    debugLog('点击发送按钮 -> 忽略交互');
                    return;
                }
            }
        }

        // 3. 通用交互记录
        State.userInteracting = true;
        if (State.interactionTimer) clearTimeout(State.interactionTimer);

        // 100ms 后自动清除交互状态，认为后续滚动是自动的
        State.interactionTimer = setTimeout(() => {
            State.userInteracting = false;
        }, 100);
    }

    function initInteractionListeners() {
        const events = ['mousedown', 'mouseup', 'keydown', 'keyup', 'touchstart', 'touchend', 'wheel', 'click'];
        events.forEach(evt => window.addEventListener(evt, handleUserInteraction, { capture: true, passive: true }));
    }

    // ==================== 滚动拦截逻辑 ====================

    function shouldBlock() {
        return State.pageReady && State.blocked && !State.userInteracting;
    }

    function createOverride(originalMethod, name, isElementMethod = false) {
        return function (...args) {
            if (shouldBlock()) {
                debugLog(`已拦截 ${name}`, args);
                return;
            }
            // debugLog(`允许 ${name}`, args);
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
            if (event.data?.type === 'GEMINI_SCROLL_TOGGLE') {
                State.blocked = event.data.enabled;
                debugLog('滚动拦截状态更新:', State.blocked);
            }
        });
    }

    function init() {
        overrideVisibilityAPI();
        initInteractionListeners();
        overrideScrollMethods();
        overrideHistoryAPI();
        initMessaging();

        setTimeout(() => {
            State.pageReady = true;
            debugLog('滚动拦截系统启动完毕');
        }, CONFIG.ACTIVATION_DELAY);

        console.log('[Gemini 助手] 滚动拦截脚本已加载 (Refactored)');
    }

    init();

})();

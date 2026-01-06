/**
 * Gemini 助手 - 滚动 API 拦截脚本
 * 
 * 注入到 MAIN world，阻止 Gemini 的自动滚动行为
 */

(function () {
    'use strict';

    // ==================== 配置 ====================

    const ACTIVATION_DELAY = 2000;  // 页面加载后延迟启用（毫秒）
    const DEBUG = false;            // 调试模式

    // ==================== 状态管理 ====================

    window.__GEMINI_SCROLL_BLOCKED__ = true;  // 默认启用滚动拦截
    let isPageReady = false;
    let isUserInteracting = false; // 用户交互标志
    let interactionTimer = null;

    // ==================== Page Visibility API 拦截 (防止后台节流) ====================

    // 保存原始值
    const originalHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    const originalVisibilityState = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');

    // 覆盖 document.hidden - 始终返回 false (可见)
    Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: function () {
            return false;
        }
    });

    // 覆盖 document.visibilityState - 始终返回 'visible'
    Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: function () {
            return 'visible';
        }
    });

    // 拦截 visibilitychange 事件
    const originalAddEventListener = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
        if (type === 'visibilitychange') {
            console.log('[Gemini 助手] 已拦截 visibilitychange 事件监听');
            // 仍然注册，但由于 visibilityState 始终是 visible，事件不会触发有意义的变化
        }
        return originalAddEventListener.call(this, type, listener, options);
    };

    console.log('[Gemini 助手] Page Visibility API 已被覆盖 (标签页将始终被视为可见)');

    // ==================== 保存原始方法 ====================

    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const originalElementScrollTo = Element.prototype.scrollTo;
    const originalWindowScrollTo = window.scrollTo;
    const originalWindowScroll = window.scroll;
    const originalElementScroll = Element.prototype.scroll;

    // ==================== 辅助函数 ====================

    function debugLog(...args) {
        if (DEBUG) console.log('[Gemini 助手]', ...args);
    }

    function shouldBlockScroll() {
        if (!isPageReady) return false;
        if (!window.__GEMINI_SCROLL_BLOCKED__) return false;
        return true;
    }

    // 优化：使用事件监听代替 stack trace 检查
    function handleUserInteraction() {
        isUserInteracting = true;
        if (interactionTimer) clearTimeout(interactionTimer);
        // 100ms 内的滚动被认为是用户触发的
        interactionTimer = setTimeout(() => {
            isUserInteracting = false;
        }, 100);
    }

    function isUserTriggered() {
        // 优先检查事件标志 (极快)
        if (isUserInteracting) return true;

        // 降级策略：仅在非常具体的情况下才可能需要 stack trace，但这里为了性能完全移除
        // 如果发现误判，可以考虑加回 stack trace 作为备选，但目前通常没必要
        return false;
    }

    // 监听用户交互事件
    const interactionEvents = ['mousedown', 'mouseup', 'keydown', 'keyup', 'touchstart', 'touchend', 'wheel', 'click'];
    interactionEvents.forEach(event => {
        window.addEventListener(event, handleUserInteraction, { capture: true, passive: true });
    });

    // ==================== 导航检测 (SPA 切换允许滚动) ====================

    function temporarilyAllowScroll() {
        if (!isPageReady) return;
        debugLog('检测到导航，暂时允许滚动');
        isPageReady = false;
        setTimeout(() => {
            isPageReady = true;
            debugLog('滚动拦截重新激活');
        }, 2000); // 给页面 2 秒时间滚动到历史位置
    }

    // 拦截 History API
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    history.pushState = function (...args) {
        temporarilyAllowScroll();
        return originalPushState.apply(this, args);
    };

    history.replaceState = function (...args) {
        temporarilyAllowScroll();
        return originalReplaceState.apply(this, args);
    };

    // 监听前进/后退
    window.addEventListener('popstate', temporarilyAllowScroll);

    // ==================== 重写滚动方法 ====================

    Element.prototype.scrollIntoView = function (arg) {
        if (shouldBlockScroll() && !isUserTriggered()) {
            debugLog('已拦截 scrollIntoView');
            return;
        }
        return originalScrollIntoView.call(this, arg);
    };

    Element.prototype.scrollTo = function (...args) {
        if (shouldBlockScroll() && !isUserTriggered()) {
            debugLog('已拦截 Element.scrollTo');
            return;
        }
        return originalElementScrollTo.apply(this, args);
    };

    Element.prototype.scroll = function (...args) {
        if (shouldBlockScroll() && !isUserTriggered()) {
            debugLog('已拦截 Element.scroll');
            return;
        }
        return originalElementScroll.apply(this, args);
    };

    window.scrollTo = function (...args) {
        if (shouldBlockScroll() && !isUserTriggered()) {
            debugLog('已拦截 window.scrollTo');
            return;
        }
        return originalWindowScrollTo.apply(window, args);
    };

    window.scroll = function (...args) {
        if (shouldBlockScroll() && !isUserTriggered()) {
            debugLog('已拦截 window.scroll');
            return;
        }
        return originalWindowScroll.apply(window, args);
    };

    // ==================== 初始化 ====================

    setTimeout(() => {
        isPageReady = true;
        debugLog('滚动拦截已激活');
    }, ACTIVATION_DELAY);

    window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        if (event.data && event.data.type === 'GEMINI_SCROLL_TOGGLE') {
            window.__GEMINI_SCROLL_BLOCKED__ = event.data.enabled;
            debugLog('滚动拦截:', event.data.enabled ? '启用' : '禁用');
        }
    });

    console.log('[Gemini 助手] 滚动拦截脚本已加载 (Optimized)');
})();

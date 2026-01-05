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

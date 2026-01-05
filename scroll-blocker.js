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

    function isUserTriggered() {
        try {
            const stack = new Error().stack || '';
            const userPatterns = ['click', 'keydown', 'keyup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel'];
            for (const pattern of userPatterns) {
                if (stack.toLowerCase().includes(pattern)) return true;
            }
            return false;
        } catch (e) {
            return false;
        }
    }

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

    console.log('[Gemini 助手] 滚动拦截脚本已加载');
})();

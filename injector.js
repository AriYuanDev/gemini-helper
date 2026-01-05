/**
 * Gemini 助手 - Content Script
 * 
 * 功能：
 * 1. 注入滚动拦截脚本到 MAIN world
 * 2. 监听 DOM 变化检测生成状态
 * 3. 发送通知到 Service Worker
 */

(function () {
    'use strict';

    // ==================== 注入滚动拦截脚本 ====================

    function injectScrollBlocker() {
        const script = document.createElement('script');
        script.src = chrome.runtime.getURL('scroll-blocker.js');
        script.onload = function () { this.remove(); };
        (document.head || document.documentElement).appendChild(script);
        console.log('[Gemini 助手] 滚动拦截脚本已注入');
    }

    // 立即注入（document_start 时机）
    injectScrollBlocker();

    // ==================== 生成状态监测 ====================

    const GenerationState = { IDLE: 'idle', GENERATING: 'generating' };
    let currentState = GenerationState.IDLE;
    let lastResponseCount = 0;
    let debounceTimer = null;

    // 停止按钮选择器
    const STOP_BUTTON_SELECTORS = [
        'button[aria-label="Stop responding"]',
        'button[aria-label="停止响应"]',
        'button[aria-label="Stop response"]'
    ];

    // 错误关键词
    const ERROR_KEYWORDS = ['网络错误', 'Network error', '重试', 'Retry', '出错', 'error', '失败', 'failed'];

    // 回复容器选择器
    const RESPONSE_SELECTORS = [
        '[data-message-author-role="model"]',
        '.model-response-text',
        '.response-container',
        'message-content'
    ];

    function isElementVisible(el) {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
    }

    function isStopButtonVisible() {
        for (const selector of STOP_BUTTON_SELECTORS) {
            const btn = document.querySelector(selector);
            if (btn && isElementVisible(btn)) return true;
        }
        return false;
    }

    function detectError() {
        const text = document.body.innerText || '';
        for (const kw of ERROR_KEYWORDS) {
            if (text.includes(kw)) {
                const alerts = document.querySelectorAll('[role="alert"], .error-message, .snackbar');
                for (const alert of alerts) {
                    if (isElementVisible(alert) && alert.textContent.includes(kw)) {
                        return alert.textContent.slice(0, 100);
                    }
                }
            }
        }
        return null;
    }

    function getResponseCount() {
        let count = 0;
        for (const selector of RESPONSE_SELECTORS) {
            count = Math.max(count, document.querySelectorAll(selector).length);
        }
        return count;
    }

    function getLatestResponseSummary() {
        for (const selector of RESPONSE_SELECTORS) {
            const elements = document.querySelectorAll(selector);
            if (elements.length > 0) {
                const text = (elements[elements.length - 1].textContent || '').trim().replace(/\s+/g, ' ');
                if (text.length > 0) {
                    return text.length > 30 ? text.slice(0, 30) + '...' : text;
                }
            }
        }
        return '回复内容已生成';
    }

    function sendNotification(type, message) {
        chrome.runtime.sendMessage({
            action: 'showNotification',
            type: type,
            message: message,
            url: window.location.href
        });
    }

    function checkState() {
        const stopVisible = isStopButtonVisible();
        const error = detectError();
        const responseCount = getResponseCount();

        if (currentState === GenerationState.IDLE && stopVisible) {
            currentState = GenerationState.GENERATING;
            lastResponseCount = responseCount;
            console.log('[Gemini 助手] 开始生成...');
        }
        else if (currentState === GenerationState.GENERATING) {
            if (error) {
                sendNotification('error', error);
                currentState = GenerationState.IDLE;
                console.log('[Gemini 助手] 生成失败');
            }
            else if (!stopVisible && responseCount >= lastResponseCount) {
                const summary = getLatestResponseSummary();
                sendNotification('success', summary);
                lastResponseCount = responseCount;
                currentState = GenerationState.IDLE;
                console.log('[Gemini 助手] 生成完成');
            }
        }
    }

    function debouncedCheck() {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(checkState, 500);
    }

    // ==================== MutationObserver ====================

    function initObserver() {
        const observer = new MutationObserver((mutations) => {
            for (const m of mutations) {
                if (m.addedNodes.length || m.removedNodes.length || m.type === 'attributes') {
                    debouncedCheck();
                    break;
                }
            }
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['aria-label', 'class', 'style', 'hidden']
        });

        console.log('[Gemini 助手] DOM 观察器已启动');
        debouncedCheck();
    }

    // ==================== 消息监听 ====================

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.action === 'toggleScroll') {
            window.postMessage({ type: 'GEMINI_SCROLL_TOGGLE', enabled: message.enabled }, '*');
            sendResponse({ success: true });
        }
        return true;
    });

    // ==================== 状态同步 ====================

    function syncState() {
        chrome.storage.local.get(['scrollBlockerEnabled'], (result) => {
            const enabled = result.scrollBlockerEnabled !== false;
            window.postMessage({ type: 'GEMINI_SCROLL_TOGGLE', enabled: enabled }, '*');
        });
    }

    // ==================== 初始化 ====================

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { initObserver(); syncState(); });
    } else {
        initObserver();
        syncState();
    }

    console.log('[Gemini 助手] Content Script 已加载');
})();

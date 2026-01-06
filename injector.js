/**
 * Gemini 助手 - Content Script
 * 
 * 功能：
 * 1. 注入滚动拦截脚本到 MAIN world
 * 2. 监听 DOM 变化检测生成状态
 * 3. 发送通知到 Service Worker
 * 4. 隐藏 My Stuff 侧边栏
 */

(function () {
    'use strict';

    // ==================== 注入滚动拦截脚本 ====================
    // 注：scroll-blocker.js 现已通过 manifest.json 直接注入到 MAIN world
    // 这种方式兼容性更好，且支持 iframe


    // ==================== 生成状态监测 ====================

    const GenerationState = { IDLE: 'idle', GENERATING: 'generating' };
    let currentState = GenerationState.IDLE;
    let lastResponseCount = 0;
    let debounceTimer = null;
    let notificationEnabled = true;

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
        if (!notificationEnabled) return;
        // 检查扩展上下文是否有效
        if (!chrome.runtime?.id) {
            console.log('[Gemini 助手] 扩展上下文已失效，请刷新页面');
            return;
        }
        try {
            chrome.runtime.sendMessage({
                action: 'showNotification',
                type: type,
                message: message,
                url: window.location.href
            }, () => {
                // 忽略可能的错误
                if (chrome.runtime.lastError) { /* 静默处理 */ }
            });
        } catch (e) {
            // 静默处理
        }
    }

    function checkState() {
        const stopVisible = isStopButtonVisible();

        if (currentState === GenerationState.IDLE && stopVisible) {
            currentState = GenerationState.GENERATING;
            console.log('[Gemini 助手] 开始生成...');
        }
        else if (currentState === GenerationState.GENERATING && !stopVisible) {
            // 本地检测（在前台时更快响应）
            // 后台检测由 webRequest API 负责
            currentState = GenerationState.IDLE;
            console.log('[Gemini 助手] 本地检测到生成完成');
        }
    }

    function debouncedCheck() {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(checkState, 500);
    }

    // ==================== My Stuff 隐藏功能 ====================

    const TOGGLE_BTN_CLASS = 'gemini-helper-toggle-btn';
    let myStuffHideEnabled = true;

    function hideMyStuff() {
        if (!myStuffHideEnabled) return;

        // 查找 My Stuff 侧边栏入口按钮
        const myStuffIndicator = document.querySelector('[data-test-id="my-stuff-side-nav-entry-button"]');

        if (myStuffIndicator) {
            // 向上查找容器
            const container = myStuffIndicator.closest('.side-nav-entry-container');

            if (container) {
                // 检查是否已添加过切换按钮
                const prevSibling = container.previousElementSibling;
                const hasButton = prevSibling && prevSibling.classList.contains(TOGGLE_BTN_CLASS);

                if (!hasButton) {
                    console.log('[Gemini 助手] 成功锁定 My Stuff 容器');
                    addMyStuffToggle(container);
                }
            }
        }
    }

    function addMyStuffToggle(target) {
        // 隐藏目标
        target.style.display = 'none';

        // 创建切换按钮
        const btn = document.createElement('div');
        btn.classList.add(TOGGLE_BTN_CLASS);
        btn.innerHTML = '<span>👁️ My Stuff</span>';

        // 样式
        btn.style.cssText = `
            cursor: pointer;
            margin: 6px 12px;
            padding: 8px 0;
            font-size: 13px;
            color: #444746;
            background: transparent;
            border-radius: 100px;
            text-align: center;
            user-select: none;
            transition: background 0.2s;
            font-family: "Google Sans", sans-serif;
        `;

        // 悬停效果
        btn.onmouseenter = () => btn.style.background = 'rgba(0,0,0,0.06)';
        btn.onmouseleave = () => btn.style.background = 'transparent';

        // 点击切换
        btn.onclick = function () {
            if (target.style.display === 'none') {
                target.style.display = '';
                btn.innerHTML = '<span>❌ 收起</span>';
            } else {
                target.style.display = 'none';
                btn.innerHTML = '<span>👁️ My Stuff</span>';
            }
        };

        // 插入页面
        if (target.parentNode) {
            target.parentNode.insertBefore(btn, target);
        }
    }

    function removeMyStuffToggle() {
        // 移除所有切换按钮并恢复显示
        const buttons = document.querySelectorAll('.' + TOGGLE_BTN_CLASS);
        buttons.forEach(btn => {
            const nextSibling = btn.nextElementSibling;
            if (nextSibling) {
                nextSibling.style.display = '';
            }
            btn.remove();
        });
    }

    // ==================== Markdown 渲染修复 (Markdown-it) ====================

    /**
     * 根据字符偏移量获取 DOM Range
     * 用于处理跨越多个文本节点的匹配
     */
    function getRangeFromOffsets(container, startOffset, endOffset) {
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
        let currentPos = 0;
        let startNode, startNodePos, endNode, endNodePos;
        let node;

        while (node = walker.nextNode()) {
            const nodeLength = node.nodeValue.length;
            if (!startNode && currentPos + nodeLength >= startOffset) {
                startNode = node;
                startNodePos = startOffset - currentPos;
            }
            if (!endNode && currentPos + nodeLength >= endOffset) {
                endNode = node;
                endNodePos = endOffset - currentPos;
                break;
            }
            currentPos += nodeLength;
        }

        if (startNode && endNode) {
            try {
                const range = document.createRange();
                range.setStart(startNode, startNodePos);
                range.setEnd(endNode, endNodePos);
                return range;
            } catch (e) {
                return null;
            }
        }
        return null;
    }

    // 初始化 markdown-it 实例
    // 禁用 html 标签以防 XSS，启用 linkify
    let md = null;

    function ensureMarkdownIt() {
        if (!md && window.markdownit) {
            md = window.markdownit({
                html: false,
                linkify: true,
                breaks: true,
                typographer: true // 智能引号支持
            });
            console.log('[Gemini 助手] Markdown-it 引擎已就绪');
        }
        return md;
    }

    function fixMarkdownRendering() {
        const parser = ensureMarkdownIt();
        if (!parser) return;

        for (const selector of RESPONSE_SELECTORS) {
            const containers = document.querySelectorAll(selector);
            for (const container of containers) {
                // 忽略已经处理过且内容未发生深刻变化的容器
                const fullText = container.textContent || '';
                // 只有当存在未被渲染的 ** 时才处理
                if (!fullText.includes('**')) continue;

                // 简单的正则匹配：\*\*([\s\S]+?)\*\*
                // 用于定位需要被替换的片段，然后交给 markdown-it 渲染
                const regex = /\*\*([\s\S]+?)\*\*/g;
                const matches = [];
                let match;

                while ((match = regex.exec(fullText)) !== null) {
                    matches.push({
                        start: match.index,
                        end: regex.lastIndex,
                        text: match[0] // 包括 **
                    });
                }

                if (matches.length > 0) {
                    // 从后往前处理
                    for (let i = matches.length - 1; i >= 0; i--) {
                        const m = matches[i];

                        // 获取范围
                        const range = getRangeFromOffsets(container, m.start, m.end);

                        if (range) {
                            try {
                                // 使用 markdown-it 渲染这段文本
                                const renderedHtml = parser.renderInline(m.text);

                                // 创建一个临时容器来转换 HTML 字符串为 DOM 节点
                                const tempDiv = document.createElement('div');
                                tempDiv.innerHTML = renderedHtml;

                                // 提取转换后的节点
                                const fragment = document.createDocumentFragment();
                                while (tempDiv.firstChild) {
                                    fragment.appendChild(tempDiv.firstChild);
                                }

                                // 替换原文
                                range.deleteContents();
                                range.insertNode(fragment);

                                // console.log('[Gemini 助手] Markdown-it 修复:', m.text);
                            } catch (e) {
                                // console.error('[Gemini 助手] Markdown-it 渲染失败:', e);
                            }
                        }
                    }
                }
            }
        }
    }

    // ==================== MutationObserver ====================

    function initObserver() {
        const observer = new MutationObserver((mutations) => {
            let shouldCheck = false;
            let stopButtonRemoved = false;

            for (const m of mutations) {
                if (m.addedNodes.length || m.removedNodes.length || m.type === 'attributes') {
                    shouldCheck = true;
                }

                // 特别检测停止按钮是否被移除
                if (currentState === GenerationState.GENERATING && m.removedNodes.length) {
                    for (const node of m.removedNodes) {
                        if (node.nodeType === 1 &&
                            (node.matches?.('button[aria-label*="Stop"]') ||
                                node.querySelector?.('button[aria-label*="Stop"]'))) {
                            stopButtonRemoved = true;
                        }
                    }
                }
            }

            if (stopButtonRemoved) {
                // 如果发现停止按钮被移除，立即检查，不防抖
                console.log('[Gemini 助手] 检测到停止按钮移除，立即检查状态');
                checkState();
            } else if (shouldCheck) {
                debouncedCheck();
            }

            if (shouldCheck) {
                hideMyStuff();
                // 由于 Markdown 修复操作 DOM，需要小心避免死循环
                // 这里不做去抖动，因为文本替换后会再次触发 Observer
                // 但因为我们的逻辑是查找 **，替换后就没有 ** 了，所以理论上是收敛的
                fixMarkdownRendering();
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
        hideMyStuff();
        fixMarkdownRendering();
    }

    // ==================== 消息监听 ====================

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.action === 'toggleScroll') {
            window.postMessage({ type: 'GEMINI_SCROLL_TOGGLE', enabled: message.enabled }, '*');
            sendResponse({ success: true });
        }
        if (message.action === 'toggleNotification') {
            notificationEnabled = message.enabled;
            sendResponse({ success: true });
        }
        if (message.action === 'toggleMyStuffHide') {
            myStuffHideEnabled = message.enabled;
            if (myStuffHideEnabled) {
                hideMyStuff();
            } else {
                removeMyStuffToggle();
            }
            sendResponse({ success: true });
        }
        return true;
    });

    // ==================== 滚动到底部按钮 ====================

    function addScrollToBottomButton() {
        const BUTTON_ID = 'gemini-scroll-bottom-btn';
        if (document.getElementById(BUTTON_ID)) return;

        const btn = document.createElement('div');
        btn.id = BUTTON_ID;
        btn.innerHTML = `
            <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
                <path d="M11 4H13V16L18.5 10.5L19.92 11.92L12 19.84L4.08 11.92L5.5 10.5L11 16V4Z" />
            </svg>
        `;

        btn.style.cssText = `
            position: fixed;
            bottom: 20px;
            right: 20px;
            width: 48px;
            height: 48px;
            background-color: #f1f3f4;
            color: #444746;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
            z-index: 9999;
            transition: all 0.2s;
            opacity: 0.8;
        `;

        btn.onmouseenter = () => {
            btn.style.backgroundColor = '#e3e3e3';
            btn.style.opacity = '1';
            btn.style.transform = 'translateY(-2px)';
            btn.style.boxShadow = '0 6px 8px rgba(0, 0, 0, 0.15)';
        };

        btn.onmouseleave = () => {
            btn.style.backgroundColor = '#f1f3f4';
            btn.style.opacity = '0.8';
            btn.style.transform = 'translateY(0)';
            btn.style.boxShadow = '0 4px 6px rgba(0, 0, 0, 0.1)';
        };

        btn.onclick = (e) => {
            e.stopPropagation();
            console.log('[Gemini 助手] 滚动按钮被点击');

            // 视觉反馈
            btn.style.transform = 'scale(0.9)';
            setTimeout(() => btn.style.transform = 'scale(1)', 100);

            let scrolled = false;

            // 2. 智能识别主聊天滚动容器
            let targetContainer = null;

            // 策略 A: 找到最后一条消息，向上寻找所属的滚动容器
            // 这是最准确的方法，因为消息一定在聊天区域内
            const MESSAGE_SELECTORS = [
                '[data-message-author-role]',
                'message-content',
                '.model-response-text',
                'user-query'
            ];

            for (const selector of MESSAGE_SELECTORS) {
                const messages = document.querySelectorAll(selector);
                if (messages.length > 0) {
                    const lastMsg = messages[messages.length - 1];
                    let parent = lastMsg.parentElement;
                    while (parent && parent !== document.body) {
                        const style = window.getComputedStyle(parent);
                        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && parent.scrollHeight > parent.clientHeight) {
                            targetContainer = parent;
                            break;
                        }
                        parent = parent.parentElement;
                    }
                }
                if (targetContainer) break;
            }

            // 策略 B: 如果策略 A 失败，遍历页面寻找最大的居中滚动容器（排除侧边栏）
            if (!targetContainer) {
                const allElements = document.querySelectorAll('*');
                let maxArea = 0;

                for (const el of allElements) {
                    if (el.scrollHeight > el.clientHeight && el.clientHeight > 0) {
                        const style = window.getComputedStyle(el);
                        if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
                            const rect = el.getBoundingClientRect();

                            // 排除侧边栏：侧边栏通常较窄且靠左
                            // 假设：宽度小于 400px 且靠左 (left < 100) 的通常是侧边栏
                            if (rect.width < 400 && rect.left < 100) {
                                // console.log('Ignored sidebar:', el);
                                continue;
                            }

                            // 找面积最大的滚动容器
                            const area = rect.width * rect.height;
                            if (area > maxArea) {
                                maxArea = area;
                                targetContainer = el;
                            }
                        }
                    }
                }
            }

            // 执行滚动
            if (targetContainer) {
                targetContainer.scrollTo({ top: targetContainer.scrollHeight, behavior: 'smooth' });
                scrolled = true;
                console.log('[Gemini 助手] 滚动特定容器:', targetContainer);
            }
            else if (document.body.scrollHeight > window.innerHeight) {
                // 兜底：Window 滚动
                window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
                scrolled = true;
            }

            // 3. 再次触发 End 键模拟
            document.dispatchEvent(new KeyboardEvent('keydown', {
                key: 'End', keyCode: 35, which: 35, code: 'End',
                bubbles: true, cancelable: true
            }));

            if (!scrolled) {
                console.log('[Gemini 助手] 未找到可滚动的容器');
            }
        };

        document.body.appendChild(btn);
    }

    // ==================== 状态同步 ====================

    function syncState() {
        chrome.storage.local.get(['scrollBlockerEnabled', 'notificationEnabled', 'myStuffHideEnabled'], (result) => {
            const scrollEnabled = result.scrollBlockerEnabled !== false;
            notificationEnabled = result.notificationEnabled !== false;
            myStuffHideEnabled = result.myStuffHideEnabled !== false;

            window.postMessage({ type: 'GEMINI_SCROLL_TOGGLE', enabled: scrollEnabled }, '*');

            if (myStuffHideEnabled) {
                hideMyStuff();
            }
        });
    }

    // ==================== 初始化 ====================

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            initObserver();
            syncState();
            addScrollToBottomButton();
        });
    } else {
        initObserver();
        syncState();
        addScrollToBottomButton();
    }

    // 轮询检查 My Stuff (Gemini 动态加载)
    setInterval(hideMyStuff, 1000);

    console.log('[Gemini 助手] Content Script 已加载');
})();

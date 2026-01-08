/**
 * Gemini 助手 - Content Script
 * 
 * 功能：
 * 1. 注入滚动拦截脚本到 MAIN world
 * 2. 监听 DOM 变化检测生成状态
 * 3. 发送通知到 Service Worker
 * 4. 隐藏 My Stuff 侧边栏
 * 5. 修复 Markdown 渲染问题
 */

(function () {
    'use strict';

    // ==================== 配置与常量 ====================

    const CONFIG = {
        SELECTORS: {
            STOP_BUTTON: [
                'button[aria-label="Stop responding"]',
                'button[aria-label="停止响应"]',
                'button[aria-label="Stop response"]'
            ],
            ERROR_MSG: [
                '[role="alert"]',
                '.error-message',
                '.snackbar'
            ],
            RESPONSE_CONTAINER: [
                '[data-message-author-role="model"]',
                '.model-response-text',
                '.response-container',
                'message-content'
            ],
            MY_STUFF_ENTRY: '[data-test-id="my-stuff-side-nav-entry-button"]',
            SCROLL_CONTAINER_CANDIDATES: [
                '[data-message-author-role]',
                'message-content',
                '.model-response-text',
                'user-query'
            ]
        },
        ERROR_KEYWORDS: ['网络错误', 'Network error', '重试', 'Retry', '出错', 'error', '失败', 'failed'],
        // 样式
        CSS: {
            SCROLL_BTN: `
                #gemini-scroll-bottom-btn {
                    position: fixed; bottom: 20px; right: 20px; width: 48px; height: 48px;
                    background-color: #f1f3f4; color: #444746; border-radius: 50%;
                    display: flex; align-items: center; justify-content: center;
                    cursor: pointer; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
                    z-index: 9999; transition: all 0.2s; opacity: 0.8;
                }
                #gemini-scroll-bottom-btn:hover {
                    background-color: #e3e3e3; opacity: 1; transform: translateY(-2px);
                    box-shadow: 0 6px 8px rgba(0, 0, 0, 0.15);
                }
                #gemini-scroll-bottom-btn:active { transform: scale(0.9); }
                @media (max-width: 900px) { #gemini-scroll-bottom-btn { bottom: 150px !important; } }
            `,
            TOGGLE_BTN: `
                .gemini-helper-toggle-btn {
                    cursor: pointer; margin: 6px 12px; padding: 8px 0; font-size: 13px;
                    color: #444746; background: transparent; border-radius: 100px;
                    text-align: center; user-select: none; transition: background 0.2s;
                    font-family: "Google Sans", sans-serif;
                }
                .gemini-helper-toggle-btn:hover { background: rgba(0,0,0,0.06); }
            `
        }
    };

    // ==================== 工具类 ====================

    const Utils = {
        debounce(func, wait) {
            let timeout;
            return function (...args) {
                clearTimeout(timeout);
                timeout = setTimeout(() => func.apply(this, args), wait);
            };
        },

        isElementVisible(el) {
            if (!el) return false;
            const style = window.getComputedStyle(el);
            return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
        },

        injectStyle(id, css) {
            if (document.getElementById(id)) return;
            const style = document.createElement('style');
            style.id = id;
            style.textContent = css;
            document.head.appendChild(style);
        },

        // 查找最佳滚动容器
        findScrollContainer() {
            // 策略 1: 从最后一条消息向上找
            for (const selector of CONFIG.SELECTORS.SCROLL_CONTAINER_CANDIDATES) {
                const messages = document.querySelectorAll(selector);
                if (messages.length > 0) {
                    const lastMsg = messages[messages.length - 1];
                    let parent = lastMsg.parentElement;
                    while (parent && parent !== document.body) {
                        const style = window.getComputedStyle(parent);
                        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && parent.scrollHeight > parent.clientHeight) {
                            return parent;
                        }
                        parent = parent.parentElement;
                    }
                }
            }

            // 策略 2: 找面积最大的滚动容器
            const allElements = document.querySelectorAll('*');
            let maxArea = 0;
            let bestCandidate = null;

            for (const el of allElements) {
                if (el.scrollHeight > el.clientHeight && el.clientHeight > 0) {
                    const style = window.getComputedStyle(el);
                    if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
                        const rect = el.getBoundingClientRect();
                        // 排除可能的侧边栏
                        if (rect.width < 400 && rect.left < 100) continue;

                        const area = rect.width * rect.height;
                        if (area > maxArea) {
                            maxArea = area;
                            bestCandidate = el;
                        }
                    }
                }
            }
            return bestCandidate;
        }
    };

    // ==================== 模块：状态监测 ====================

    class StateMonitor {
        constructor() {
            this.state = 'idle'; // 'idle' | 'generating'
            this.check = Utils.debounce(this._checkState.bind(this), 500);
        }

        _checkState() {
            const isGenerating = this._isStopButtonVisible();

            if (this.state === 'idle' && isGenerating) {
                this.state = 'generating';
                console.log('[Gemini 助手] 开始生成...');
            } else if (this.state === 'generating' && !isGenerating) {
                this.state = 'idle';
                console.log('[Gemini 助手] 生成完成');
            }
        }

        _isStopButtonVisible() {
            return CONFIG.SELECTORS.STOP_BUTTON.some(selector => {
                const btn = document.querySelector(selector);
                return btn && Utils.isElementVisible(btn);
            });
        }

        get isGenerating() {
            return this.state === 'generating';
        }
    }

    // ==================== 模块：Markdown 修复 ====================

    class MarkdownPatcher {
        constructor() {
            this.md = null;
            this.processedNodes = new WeakSet(); // 避免重复处理
        }

        _ensureMarkdownIt() {
            if (!this.md && window.markdownit) {
                this.md = window.markdownit({
                    html: false, linkify: true, breaks: true, typographer: true
                });
                console.log('[Gemini 助手] Markdown-it 引擎已就绪');
            }
            return this.md;
        }

        fix(mutations) {
            // 性能优化：仅当 mutation 涉及文本变化或特定容器时才扫描
            // 如果没有传入 mutations (手动调用)，则全局扫描
            const parser = this._ensureMarkdownIt();
            if (!parser) return;

            // 收集候选容器
            let candidates = new Set();
            if (mutations) {
                for (const m of mutations) {
                    if (m.type === 'characterData') {
                        candidates.add(m.target.parentElement);
                    } else if (m.type === 'childList') {
                        m.addedNodes.forEach(node => {
                            if (node.nodeType === 1) candidates.add(node);
                        });
                    }
                }
            } else {
                CONFIG.SELECTORS.RESPONSE_CONTAINER.forEach(sel => {
                    document.querySelectorAll(sel).forEach(el => candidates.add(el));
                });
            }

            // 如果没有明确的目标，可能是在初始化，尝试扫描所有响应容器（节流后）
            if (candidates.size === 0 && !mutations) {
                CONFIG.SELECTORS.RESPONSE_CONTAINER.forEach(sel => {
                    document.querySelectorAll(sel).forEach(el => candidates.add(el));
                });
            }

            candidates.forEach(container => this._processContainer(container, parser));
        }

        _processContainer(container, parser) {
            if (!container || !container.textContent) return;

            // 快速检查是否包含 **
            if (container.textContent.indexOf('**') === -1) return;

            // 这里简化逻辑：我们只查找作为直接文本子节点或简单嵌套文本的 ** pattern
            // 完整遍历 DOM 树寻找文本节点
            const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
            let node;
            const regex = /\*\*([\s\S]+?)\*\*/g;

            while (node = walker.nextNode()) {
                // 如果父级已经是我们修复过的，跳过
                if (this.processedNodes.has(node.parentElement)) continue;

                const text = node.nodeValue;
                if (!text.includes('**')) continue;

                // 简单的单节点替换策略
                // 复杂跨节点由于 Gemini 的流式输出通常是一个个 chunk，很少刚好把 ** 分开
                // 如果遇到分开的情况，当前的简单 patch 可能无法处理，但覆盖了 90% 情况

                let lastIndex = 0;
                let match;
                const fragment = document.createDocumentFragment();
                let hasMatch = false;

                while ((match = regex.exec(text)) !== null) {
                    hasMatch = true;
                    // 添加 ** 之前的文本
                    if (match.index > lastIndex) {
                        fragment.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
                    }

                    // 渲染 **BOLD** 内容
                    const renderedHtml = parser.renderInline(match[1]);
                    const span = document.createElement('span'); // 使用 span 包裹
                    span.innerHTML = renderedHtml;
                    this.processedNodes.add(span); // 标记

                    // 提取子节点放入 fragment
                    while (span.firstChild) fragment.appendChild(span.firstChild);

                    lastIndex = regex.lastIndex;
                }

                if (hasMatch) {
                    if (lastIndex < text.length) {
                        fragment.appendChild(document.createTextNode(text.slice(lastIndex)));
                    }
                    node.parentNode.replaceChild(fragment, node);
                }
            }
        }
    }

    // ==================== 模块：UI 增强 ====================

    class UIEnhancer {
        constructor() {
            this.config = {
                myStuffHide: true,
                scrollBtn: true
            };
            this.check = Utils.debounce(this._checkUI.bind(this), 500);
        }

        init() {
            if (this.config.scrollBtn) this._injectScrollButton();
            Utils.injectStyle('gemini-helper-toggle-style', CONFIG.CSS.TOGGLE_BTN);

            // 定时检查 My Stuff，因为它是动态加载的
            setInterval(() => this._hideMyStuff(), 1000);
        }

        updateConfig(newConfig) {
            Object.assign(this.config, newConfig);
            if (!this.config.myStuffHide) this._restoreMyStuff();
            else this._hideMyStuff();
        }

        _checkUI() {
            if (this.config.myStuffHide) this._hideMyStuff();
        }

        // --- My Stuff Logic ---

        _hideMyStuff() {
            if (!this.config.myStuffHide) return;

            const indicator = document.querySelector(CONFIG.SELECTORS.MY_STUFF_ENTRY);
            if (!indicator) return;

            const container = indicator.closest('.side-nav-entry-container');
            if (!container) return;

            // 检查是否已经增强过
            const prev = container.previousElementSibling;
            if (prev && prev.classList.contains('gemini-helper-toggle-btn')) return;

            this._addToggleBtn(container);
        }

        _addToggleBtn(target) {
            target.style.display = 'none';

            const btn = document.createElement('div');
            btn.className = 'gemini-helper-toggle-btn';
            btn.innerHTML = '<span>👁️ My Stuff</span>';

            btn.onclick = () => {
                const isHidden = target.style.display === 'none';
                target.style.display = isHidden ? '' : 'none';
                btn.innerHTML = isHidden ? '<span>❌ 收起</span>' : '<span>👁️ My Stuff</span>';
            };

            target.parentNode.insertBefore(btn, target);
        }

        _restoreMyStuff() {
            document.querySelectorAll('.gemini-helper-toggle-btn').forEach(btn => {
                const next = btn.nextElementSibling;
                if (next) next.style.display = '';
                btn.remove();
            });
        }

        // --- Scroll Button Logic ---

        _injectScrollButton() {
            if (document.getElementById('gemini-scroll-bottom-btn')) return;
            Utils.injectStyle('gemini-scroll-btn-style', CONFIG.CSS.SCROLL_BTN);

            const btn = document.createElement('div');
            btn.id = 'gemini-scroll-bottom-btn';
            btn.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M11 4H13V16L18.5 10.5L19.92 11.92L12 19.84L4.08 11.92L5.5 10.5L11 16V4Z" /></svg>`;

            btn.onclick = (e) => {
                e.stopPropagation();
                const container = Utils.findScrollContainer();

                if (container) {
                    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
                } else {
                    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
                }

                // 模拟 End 键
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', keyCode: 35, bubbles: true }));
            };

            document.body.appendChild(btn);
        }
    }

    // ==================== 主控类：GeminiAssistant ====================

    class GeminiAssistant {
        constructor() {
            this.stateMonitor = new StateMonitor();
            this.markdownPatcher = new MarkdownPatcher();
            this.uiEnhancer = new UIEnhancer();

            this.observer = null;
        }

        init() {
            this._syncSettings();
            this.uiEnhancer.init();
            this._initObserver();
            this._initMessageListener();

            // 初次检查
            this.stateMonitor.check();
            this.markdownPatcher.fix(); // 初始全量扫描

            console.log('[Gemini 助手] 已初始化');
        }

        _initObserver() {
            this.observer = new MutationObserver((mutations) => {
                // 1. 状态监测 (Stop 按钮变化)
                // 仅当 mutation 包含子节点变化或属性变化时才检查状态
                this.stateMonitor.check();

                // 2. UI 增强 (My Stuff 出现)
                this.uiEnhancer.check();

                // 3. Markdown 修复 (核心性能热点)
                // 交给 Patcher 内部去判断是否需要处理
                this.markdownPatcher.fix(mutations);
            });

            this.observer.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['aria-label', 'class', 'style', 'hidden', 'disabled'] // 限制属性过滤
            });
        }

        _syncSettings() {
            chrome.storage.local.get(['scrollBlockerEnabled', 'notificationEnabled', 'myStuffHideEnabled'], (result) => {
                // 通知 scroll-blocker
                window.postMessage({
                    type: 'GEMINI_SCROLL_TOGGLE',
                    enabled: result.scrollBlockerEnabled !== false
                }, '*');

                this.uiEnhancer.updateConfig({
                    myStuffHide: result.myStuffHideEnabled !== false,
                });
            });
        }

        _initMessageListener() {
            chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
                if (message.action === 'toggleScroll') {
                    window.postMessage({ type: 'GEMINI_SCROLL_TOGGLE', enabled: message.enabled }, '*');
                    sendResponse({ success: true });
                }
                else if (message.action === 'toggleMyStuffHide') {
                    this.uiEnhancer.updateConfig({ myStuffHide: message.enabled });
                    sendResponse({ success: true });
                }
                return true;
            });
        }
    }

    // ==================== 启动 ====================

    const assistant = new GeminiAssistant();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => assistant.init());
    } else {
        assistant.init();
    }

})();

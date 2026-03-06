/**
 * Gemini Helper - Content Script
 * 
 * Features:
 * 1. Inject scroll interceptor script to MAIN world
 * 2. Monitor DOM changes to detect generation state
 * 3. Send notifications to Service Worker
 * 4. Fix Markdown rendering issues
 * 5. Dynamically manage and lock browser tab title (Conversation Subject)
 */

(function () {
    'use strict';

    // ==================== Config & Constants ====================

    const CONFIG = {
        SELECTORS: {
            STOP_BUTTON: [
                'button[aria-label="Stop responding"]',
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
            SCROLL_CONTAINER_CANDIDATES: [
                '[data-message-author-role]',
                'message-content',
                '.model-response-text',
                'user-query'
            ],
            ACTION_BAR: '.message-actions, [data-test-id="message-actions"], [data-test-id="message-actions-container"], [data-test-id="message-actions-buttons"], [role="toolbar"]',
            // If primary container not found, will try .more-menu-button-container internally
            THREE_DOTS_BUTTON: 'button[data-test-id="more-menu-button"], button[aria-label*="more options"]',
            QUILLBOT_BUTTON: 'button[aria-label*="QuillBot"], button[title*="QuillBot"], .quillbot-button',
            LISTEN_BUTTON: [
                'button[aria-label="Text to speech"]',
                'button[aria-label="Listen"]'
            ]
        },
        ERROR_KEYWORDS: G_CONSTANTS.ERROR_KEYWORDS || ['error', 'failed']
    };

    // ==================== Utilities ====================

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

        // Find the best scroll container
        findScrollContainer() {
            // Strategy 1: Look up from the last message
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

            // Strategy 2: Look for the largest scrolling container in the main area
            const mainArea = document.querySelector('main') || document.body;
            const allElements = mainArea.querySelectorAll('div, section, article');
            let maxArea = 0;
            let bestCandidate = null;

            for (const el of allElements) {
                if (el.scrollHeight > el.clientHeight && el.clientHeight > 0) {
                    const style = window.getComputedStyle(el);
                    if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
                        const rect = el.getBoundingClientRect();
                        // Exclude potential sidebars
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
        },

        /**
         * Check if extension context is valid (prevents "Extension context invalidated" error)
         */
        isContextValid() {
            return !!(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
        },

        /**
         * Safely send message to Service Worker
         */
        sendMessage(msg, callback) {
            if (!this.isContextValid()) {
                console.warn('[Gemini Helper] Extension context invalidated, skipping message:', msg.action || 'unknown');
                return;
            }
            try {
                // If no callback provided, don't pass one to chrome.runtime.sendMessage
                if (!callback) {
                    chrome.runtime.sendMessage(msg).catch(() => { });
                    return;
                }

                chrome.runtime.sendMessage(msg, (response) => {
                    const lastErr = chrome.runtime.lastError;
                    if (lastErr) {
                        const errMsg = lastErr.message || '';
                        // Ignore non-fatal errors: context invalidated, message port closed, etc.
                        if (/context invalidated|message port closed|could not establish connection/i.test(errMsg)) {
                            return;
                        }
                        console.error('[Gemini Helper] Runtime.sendMessage error:', errMsg);
                    }
                    if (callback) callback(response);
                });
            } catch (e) {
                if (/context invalidated/i.test(e.message)) {
                    console.warn('[Gemini Helper] Context invalidated while sending message');
                } else {
                    console.error('[Gemini Helper] Exception while sending message:', e);
                }
            }
        }
    };

    // ==================== Module: State Monitor ====================

    class StateMonitor {
        constructor() {
            this.state = 'idle'; // 'idle' | 'generating'
            this.check = Utils.debounce(this._checkState.bind(this), 500);
        }

        _checkState() {
            const isGenerating = this._isStopButtonVisible();

            if (this.state === 'idle' && isGenerating) {
                this.state = 'generating';
                console.log('[Gemini Helper] Generation started...');
                Utils.sendMessage({ action: G_ACTIONS.GEN_STARTED });
            } else if (this.state === 'generating' && !isGenerating) {
                this.state = 'idle';
                console.log('[Gemini Helper] Generation finished');
                Utils.sendMessage({ action: G_ACTIONS.GEN_FINISHED });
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

        destroy() {
            // Placeholder for future cleanup
        }
    }

    // ==================== Module: Markdown Patcher ====================

    class MarkdownPatcher {
        constructor() {
            this.md = null;
            this.processedNodes = new WeakSet(); // Avoid duplicate processing
        }

        _ensureMarkdownIt() {
            if (!this.md && window.markdownit) {
                this.md = window.markdownit({
                    html: false, linkify: true, breaks: true, typographer: true
                });
                console.log('[Gemini Helper] Markdown-it engine ready');
            }
            return this.md;
        }

        fix(mutations) {
            // Performance optimization: only scan when mutation involves text changes or specific containers
            // If no mutations provided (manual call), perform a full scan
            const parser = this._ensureMarkdownIt();
            if (!parser) return;

            // Collect candidate containers
            let candidates = new Set();
            if (mutations) {
                for (const m of mutations) {
                    if (m.type === 'characterData') {
                        candidates.add(m.target.parentElement);
                    } else if (m.type === 'childList') {
                        m.addedNodes.forEach(node => {
                            if (node.nodeType === 1) {
                                candidates.add(node);
                            } else if (node.nodeType === 3 && node.parentElement) {
                                // Critical fix: catch added TextNodes, common in streaming output
                                candidates.add(node.parentElement);
                            }
                        });
                    }
                }
            } else {
                CONFIG.SELECTORS.RESPONSE_CONTAINER.forEach(sel => {
                    document.querySelectorAll(sel).forEach(el => candidates.add(el));
                });
            }

            // If no explicit targets, might be initializing, scan all response containers (throttled)
            if (candidates.size === 0 && !mutations) {
                CONFIG.SELECTORS.RESPONSE_CONTAINER.forEach(sel => {
                    document.querySelectorAll(sel).forEach(el => candidates.add(el));
                });
            }

            candidates.forEach(container => {
                // Performance optimization: use requestIdleCallback to avoid blocking main thread
                if (window.requestIdleCallback) {
                    window.requestIdleCallback(() => this._processContainer(container, parser), { timeout: 1000 });
                } else {
                    this._processContainer(container, parser);
                }
            });
        }

        _processContainer(container, parser) {
            if (!container) return;
            // Exclude already processed nodes to avoid infinite recursion
            if (this.processedNodes.has(container)) return;

            // Strategy 4.0: Surgical Range Replacement
            // Prevents UI interaction issues caused by innerHTML overwrites.
            // Only operates on ranges containing `**` text.

            // 1. Collect all text nodes and build logical text
            const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
            const textNodes = [];
            let node;
            let fullText = '';
            const nodeIndices = []; // Record start position of each node in fullText

            while (node = walker.nextNode()) {
                // Ignore scripts, styles, etc.
                if (['SCRIPT', 'STYLE'].includes(node.parentElement.tagName)) continue;

                textNodes.push(node);
                nodeIndices.push(fullText.length);
                fullText += node.nodeValue;
            }

            // No text containing **, skip
            if (!fullText.includes('**')) return;

            // 2. Find matches
            const regex = /\*\*([\s\S]+?)\*\*/g;
            let matches = [];
            let match;
            while ((match = regex.exec(fullText)) !== null) {
                matches.push({
                    start: match.index,
                    end: match.index + match[0].length,
                    content: match[1] // The inner content of **content**
                });
            }

            if (matches.length === 0) return;

            // 3. Apply patches in reverse order to keep indices valid
            for (let i = matches.length - 1; i >= 0; i--) {
                const { start, end, content } = matches[i];

                // Map logical index back to (Node, Offset)
                const startPos = this._mapIndexToNode(start, textNodes, nodeIndices);
                const endPos = this._mapIndexToNode(end, textNodes, nodeIndices);

                if (startPos && endPos) {
                    try {
                        const range = document.createRange();
                        range.setStart(startPos.node, startPos.offset);
                        range.setEnd(endPos.node, endPos.offset);

                        // Render Markdown
                        const renderedHtml = parser.renderInline(content);
                        const span = document.createElement('span');
                        span.className = 'gemini-helper-markdown-fix'; // Tag for identification
                        span.innerHTML = renderedHtml;

                        // Replace content
                        range.deleteContents();
                        range.insertNode(span);

                        // Mark as processed to avoid redundant scans
                        this.processedNodes.add(span);
                    } catch (e) {
                        console.error('Gemini Helper: Range patch failed', e);
                    }
                }
            }
        }

        _mapIndexToNode(index, textNodes, nodeIndices) {
            // Linear search through nodes
            for (let i = 0; i < nodeIndices.length; i++) {
                const nodeStart = nodeIndices[i];
                const node = textNodes[i];
                const nodeEnd = nodeStart + node.nodeValue.length;

                if (index >= nodeStart && index <= nodeEnd) {
                    return { node: node, offset: index - nodeStart };
                }
            }
            return null;
        }

        destroy() {
            // Placeholder for future cleanup
        }
    }

    // ==================== Module: UI Enhancer ====================

    class UIEnhancer {
        constructor() {
            this.config = {
                scrollBtn: true,
                scrollBlockerEnabled: true
            };
            this.intervalId = null;
            this.listenIntervalId = null;
            this.isDestroyed = false;
        }

        init() {
            if (this.config.scrollBtn) this._injectScrollButton();
            this._injectScrollToggleButton();
            this._hideDisclaimers();

            // Periodically inject Listen buttons as action bars are dynamically loaded
            this.intervalId = setInterval(() => {
                if (!Utils.isContextValid()) {
                    this.destroy();
                    return;
                }
                this._injectListenButtons();
                this._hideDisclaimers();
            }, 1000);
        }

        destroy() {
            if (this.isDestroyed) return;
            this.isDestroyed = true;

            if (this.intervalId) {
                clearInterval(this.intervalId);
                this.intervalId = null;
            }
            if (this.listenIntervalId) {
                clearInterval(this.listenIntervalId);
                this.listenIntervalId = null;
            }
        }

        updateConfig(newConfig) {
            Object.assign(this.config, newConfig);

            // Update scroll toggle button state
            if (newConfig.scrollBlockerEnabled !== undefined) {
                this._updateScrollToggleButton(newConfig.scrollBlockerEnabled);
            }
        }


        // --- Scroll Button Logic ---

        _injectScrollButton() {
            if (document.getElementById('gemini-helper-scroll-bottom-btn')) return;

            const btn = document.createElement('div');
            btn.id = 'gemini-helper-scroll-bottom-btn';
            btn.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M11 4H13V16L18.5 10.5L19.92 11.92L12 19.84L4.08 11.92L5.5 10.5L11 16V4Z" /></svg>`;

            btn.onclick = (e) => {
                e.stopPropagation();
                const container = Utils.findScrollContainer();

                if (container) {
                    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
                } else {
                    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
                }

                // Simulate End key
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', keyCode: 35, bubbles: true }));
            };

            document.body.appendChild(btn);
        }

        // --- Scroll Toggle Button Logic ---

        _injectScrollToggleButton() {
            if (document.getElementById('gemini-helper-scroll-toggle-btn')) return;

            const btn = document.createElement('div');
            btn.id = 'gemini-helper-scroll-toggle-btn';
            btn.title = 'Toggle Scroll Interception';
            // Lock icon for enabled (blocking scroll), Unlock for disabled
            btn.innerHTML = '🔒';

            btn.onclick = (e) => {
                e.stopPropagation();
                this.config.scrollBlockerEnabled = !this.config.scrollBlockerEnabled;
                this._updateScrollToggleButton(this.config.scrollBlockerEnabled);

                // Notify scroll-blocker.js
                window.postMessage({
                    type: G_ACTIONS.MSG_SCROLL_TOGGLE,
                    enabled: this.config.scrollBlockerEnabled
                }, '*');

                // Save to storage
                if (Utils.isContextValid()) {
                    chrome.storage.local.set({ [G_SETTINGS.SCROLL_ENABLED]: this.config.scrollBlockerEnabled });
                }
            };

            document.body.appendChild(btn);

            // Sync initial state from storage
            if (Utils.isContextValid()) {
                chrome.storage.local.get([G_SETTINGS.SCROLL_ENABLED], (result) => {
                    this.config.scrollBlockerEnabled = result[G_SETTINGS.SCROLL_ENABLED] !== false;
                    this._updateScrollToggleButton(this.config.scrollBlockerEnabled);
                });
            }
        }

        _updateScrollToggleButton(enabled) {
            const btn = document.getElementById('gemini-helper-scroll-toggle-btn');
            if (!btn) return;

            if (enabled) {
                btn.innerHTML = '🔒';
                btn.title = 'Scroll Interception: ON (Click to OFF)';
                btn.classList.remove('disabled');
            } else {
                btn.innerHTML = '🔓';
                btn.title = 'Scroll Interception: OFF (Click to ON)';
                btn.classList.add('disabled');
            }
        }

        // --- Listen Button Injection Logic ---

        _injectListenButtons() {
            const actionBars = document.querySelectorAll('.message-actions, [data-test-id="message-actions"], [data-test-id="message-actions-container"], [data-test-id="message-actions-buttons"], .more-menu-button-container, [role="toolbar"]');
            actionBars.forEach(bar => {
                // Skip nested injection
                if (bar.parentElement && bar.parentElement.closest('[data-gemini-helper-processed]')) return;

                // Robust attribute marking
                if (bar.hasAttribute('data-gemini-helper-processed')) return;

                // Double check sub-elements
                if (bar.querySelector('.gemini-helper-listen-btn')) {
                    bar.setAttribute('data-gemini-helper-processed', 'true');
                    return;
                }

                const btn = document.createElement('button');
                btn.className = 'gemini-helper-listen-btn';
                btn.setAttribute('aria-label', 'Listen');
                btn.title = 'One-click Listen';
                btn.innerHTML = `
                    <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                        <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" fill="currentColor"/>
                    </svg>
                `;

                btn.onclick = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this._triggerListen(bar);
                };

                // Insertion logic: priority before QuillBot, then before three-dots
                const quillbot = bar.querySelector(CONFIG.SELECTORS.QUILLBOT_BUTTON);
                const threeDots = bar.querySelector(CONFIG.SELECTORS.THREE_DOTS_BUTTON);

                if (quillbot) {
                    bar.insertBefore(btn, quillbot);
                    console.log('[Gemini Helper] Listen icon inserted before QuillBot');
                } else if (threeDots) {
                    bar.insertBefore(btn, threeDots);
                } else {
                    bar.appendChild(btn);
                }

                // Mark processed
                bar.setAttribute('data-gemini-helper-processed', 'true');
            });
        }

        async _triggerListen(actionBar) {
            // 1. Find the three-dots button inside this message
            const threeDots = actionBar.querySelector(CONFIG.SELECTORS.THREE_DOTS_BUTTON);
            if (!threeDots) {
                console.warn('[Gemini Helper] Menu button not found');
                return;
            }

            // 2. Click to expand menu
            threeDots.click();

            // 3. Wait for menu and click Listen
            // Menu is globally generated, scan the whole Body
            let attempts = 0;
            if (this.listenIntervalId) clearInterval(this.listenIntervalId);
            this.listenIntervalId = setInterval(() => {
                attempts++;
                let listenBtn = null;
                for (const selector of CONFIG.SELECTORS.LISTEN_BUTTON) {
                    listenBtn = document.querySelector(selector);
                    if (listenBtn) break;
                }

                if (listenBtn) {
                    listenBtn.click();
                    clearInterval(this.listenIntervalId);
                    this.listenIntervalId = null;
                    console.log('[Gemini Helper] Listen triggered');
                } else if (attempts > 20) { // 2s timeout
                    clearInterval(this.listenIntervalId);
                    this.listenIntervalId = null;
                    console.warn('[Gemini Helper] Listen button did not appear/timeout');
                }
            }, 100);
        }

        // --- Gemini Disclaimer Cleanup ---

        _hideDisclaimers() {
            const disclaimers = document.querySelectorAll('[data-test-id="disclaimer"]');
            disclaimers.forEach((el) => {
                if (!el) return;
                if (el.getAttribute('data-gemini-helper-hidden') === 'true') return;
                el.setAttribute('data-gemini-helper-hidden', 'true');
                el.style.setProperty('display', 'none', 'important');
            });
        }
    }

    // ==================== Module: Timeline UI ====================

    class TimelineUI {
        constructor() {
            this.container = null;
            this.list = null;
            this.toggleBtn = null;
            this.isExpanded = false;
        }
        init() {
            // Hide Timeline Sidebar in Side Panel (Narrow Screen or Iframe)
            // We only want the floating timeline on the top-level main page.
            if (window.innerWidth < 600 || window.self !== window.top) return;

            if (document.getElementById('gemini-helper-timeline-sidebar')) return;

            // Container
            this.container = document.createElement('div');
            this.container.id = 'gemini-helper-timeline-sidebar';
            this.container.className = this.isExpanded ? '' : 'collapsed';

            // Header
            const header = document.createElement('div');
            header.className = 'timeline-header';
            header.innerHTML = `
                <span>Timeline</span>
                <span style="font-size: 10px; opacity: 0.5;">▼</span>
            `;
            // Click header to collapse
            header.onclick = () => this.toggle();

            // List
            this.list = document.createElement('div');
            this.list.className = 'timeline-content';

            this.container.appendChild(header);
            this.container.appendChild(this.list);
            document.body.appendChild(this.container);

            // Collapsed Toggle Button
            this.toggleBtn = document.createElement('div');
            this.toggleBtn.id = 'gemini-helper-timeline-toggle';
            this.toggleBtn.innerHTML = '🧭';
            this.toggleBtn.title = 'Show Timeline';
            this.toggleBtn.onclick = () => this.toggle();
            document.body.appendChild(this.toggleBtn);

            this._updateState();
        }

        toggle() {
            this.isExpanded = !this.isExpanded;
            this._updateState();
        }

        _updateState() {
            if (!this.container || !this.toggleBtn) return;
            if (this.isExpanded) {
                this.container.style.opacity = '1';
                this.container.style.transform = 'translateX(0)';
                this.container.style.pointerEvents = 'auto';
                this.toggleBtn.style.display = 'none';
            } else {
                this.container.style.opacity = '0';
                this.container.style.transform = 'translateX(120%)';
                this.container.style.pointerEvents = 'none';
                this.toggleBtn.style.display = 'flex';
            }
        }

        render(items) {
            if (!this.list) return;

            this.list.innerHTML = '';

            if (items.length === 0) {
                const emptyMsg = document.createElement('div');
                emptyMsg.className = 'timeline-entry';
                emptyMsg.style.cssText = 'color:#aaa; cursor:default;';
                emptyMsg.textContent = 'No messages';
                this.list.appendChild(emptyMsg);
                return;
            }

            items.forEach(item => {
                const el = document.createElement('div');
                el.className = 'timeline-entry';
                // User icon (U) vs Model icon (✦) with styled badges
                const isUser = item.role === 'user';
                const iconClass = isUser ? 'user-icon' : 'model-icon';
                const iconChar = isUser ? 'U' : '✦';

                // XSS Secure Implementation
                const iconSpan = document.createElement('span');
                iconSpan.className = `role-icon ${iconClass}`;
                iconSpan.textContent = iconChar;

                const textSpan = document.createElement('span');
                textSpan.className = 'text';
                textSpan.title = item.text;
                textSpan.textContent = item.text;

                el.appendChild(iconSpan);
                el.appendChild(textSpan);

                el.onclick = () => {
                    // Highlight
                    document.querySelectorAll('.timeline-entry').forEach(e => e.classList.remove('active'));
                    el.classList.add('active');

                    // Scroll
                    const target = document.getElementById(item.id);
                    if (target) {
                        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        // Highlight target effect
                        target.style.transition = 'background 0.5s';
                        const originalBg = target.style.backgroundColor;
                        target.style.backgroundColor = 'rgba(255, 235, 59, 0.2)'; // Light yellow
                        setTimeout(() => target.style.backgroundColor = originalBg, 1500);
                    }
                };

                this.list.appendChild(el);
            });
        }

        destroy() {
            if (this.container) this.container.remove();
            if (this.toggleBtn) this.toggleBtn.remove();
        }
    }

    // ==================== Module: Timeline Scanner ====================

    class TimelineScanner {
        constructor(ui) {
            this.ui = ui;
            this.scan = Utils.debounce(this._scan.bind(this), 1000);
            this.items = []; // cache

            // Expanded Deny List
            this.DENY_LIST = G_CONSTANTS.TIMELINE_DENY_LIST || [];
        }

        init() {
            setTimeout(() => this._scan(), 2000);
        }

        _hash(str) {
            let hash = 2166136261 >>> 0;
            for (let i = 0; i < str.length; i++) {
                hash ^= str.charCodeAt(i);
                hash = Math.imul(hash, 16777619);
            }
            return 'id-' + (hash >>> 0).toString(36);
        }

        _getElementPath(el) {
            const indices = [];
            let curr = el;
            const stopTags = new Set(['BODY', 'MAIN']);

            while (curr && curr.parentElement && !stopTags.has(curr.tagName)) {
                const parent = curr.parentElement;
                const children = parent.children;
                let idx = 0;
                for (let i = 0; i < children.length; i++) {
                    if (children[i] === curr) {
                        idx = i;
                        break;
                    }
                }
                indices.push(idx);
                curr = parent;
            }

            return indices.reverse().join('.');
        }

        _ensureStableId(el, text, prefix) {
            if (el.id) return el.id;

            const path = this._getElementPath(el);
            const textHash = this._hash(text || '').replace(/^id-/, '');
            const stableId = `${prefix}-${path}-${textHash}`;
            el.id = stableId;
            return stableId;
        }

        _isDenied(text) {
            if (text.length < 2) return true;
            // Reject only if text is ALMOST EXACTLY the deny item (±5 chars tolerance)
            return this.DENY_LIST.some(d => text.includes(d) && Math.abs(text.length - d.length) < 5);
        }

        // Helper: Find the nearest User Query associated with a Model Response
        _findUserNeighbor(modelEl) {
            const MAX_ANCESTOR_DEPTH = 12; // Maximum levels to traverse upward
            let curr = modelEl;

            // Search up to MAX_ANCESTOR_DEPTH levels up
            for (let i = 0; i < MAX_ANCESTOR_DEPTH; i++) {
                if (!curr || curr.tagName === 'BODY' || curr.tagName === 'MAIN') break;

                // 1. Check explicit Custom Tag Sibling pattern
                if (curr.previousElementSibling && curr.previousElementSibling.tagName === 'USER-QUERY') {
                    const uq = curr.previousElementSibling;
                    const rawText = uq.innerText.trim().replace(/\s+/g, ' ');
                    if (!this._isDenied(rawText)) {
                        return { element: uq, text: rawText };
                    }
                }

                // 2. BFS/Linear sibling search (Backwards)
                let prev = curr.previousElementSibling;
                let siblingsChecked = 0;
                while (prev && siblingsChecked < 5) {
                    const candidateText = prev.innerText.trim().replace(/\s+/g, ' ');
                    const isInvalid = this._isDenied(candidateText);

                    if (!isInvalid) {
                        return { element: prev, text: candidateText };
                    }

                    prev = prev.previousElementSibling;
                    siblingsChecked++;
                }

                curr = curr.parentElement;
            }
            return null;
        }

        _updateDocumentTitle(items) {
            let newTitle = extractConversationTitleFromPage();

            // Strategy 2: Fallback to First User Query
            if (!newTitle) {
                const firstUserMsg = items.find(item => item.role === 'user');
                if (firstUserMsg && firstUserMsg.text) {
                    newTitle = firstUserMsg.text;
                }
            }

            // Strategy 3: Update and Persist
            if (window.geminiTitleMonitor) {
                window.geminiTitleMonitor.setDesiredTitle(newTitle);
            }
        }

        _scan() {
            const specificItems = [];
            const seenIds = new Set(); // Track added IDs to prevent duplicates in current pass

            // --- Pass 1: Model-Centric Scan ---
            const rawCandidates = Array.from(document.querySelectorAll('.model-response-text, message-content'));

            // Deduplication: Only keep top-level containers
            // Optimization: If a node is contained by another in the same list, drop it.
            const modelItems = rawCandidates.filter(candidate => {
                return !rawCandidates.some(other => other !== candidate && other.contains(candidate));
            });

            if (modelItems.length > 0) {
                modelItems.forEach((el, index) => {
                    if (el.offsetHeight === 0) return;

                    // 1. Find potential User Query for this Model Response
                    const userNeighbor = this._findUserNeighbor(el);
                    if (userNeighbor) {
                        const userId = this._ensureStableId(userNeighbor.element, userNeighbor.text, 'user');

                        // Assign ID if missing
                        if (!userNeighbor.element.id) userNeighbor.element.id = userId;

                        if (!seenIds.has(userId)) {
                            specificItems.push({
                                id: userId,
                                role: 'user',
                                text: userNeighbor.text.substring(0, 50),
                                element: userNeighbor.element
                            });
                            seenIds.add(userId);
                        }
                    }

                    // 2. Process Model Response itself
                    const text = el.innerText.trim().replace(/\s+/g, ' ');
                    if (this._isDenied(text)) return; // Skip noise

                    const stableId = this._ensureStableId(el, text, 'model');

                    if (!seenIds.has(stableId)) {
                        specificItems.push({
                            id: stableId,
                            role: 'model',
                            text: text.substring(0, 50),
                            element: el
                        });
                        seenIds.add(stableId);
                    }
                });
            }

            // --- Pass 2: Standalone User Query Scan (Catch Pending/Orphaned Queries) ---
            const allUserQueries = document.querySelectorAll('USER-QUERY');
            if (allUserQueries.length > 0) {
                // We mainly care about the LAST one, but let's be robust and check all 
                // meaningful ones that might have been missed (e.g. if Model Response was totally hidden)
                allUserQueries.forEach(uq => {
                    const text = uq.innerText.trim().replace(/\s+/g, ' ');
                    if (this._isDenied(text)) return;

                    const userId = this._ensureStableId(uq, text, 'user');

                    if (!seenIds.has(userId)) {
                        if (!uq.id) uq.id = userId;
                        specificItems.push({
                            id: userId,
                            role: 'user',
                            text: text.substring(0, 50),
                            element: uq
                        });
                        seenIds.add(userId);
                    }
                });
            }

            // --- Final Sort: DOM Order ---
            // This is the source of truth for the timeline order.
            if (specificItems.length > 1) {
                specificItems.sort((a, b) => {
                    if (!a.element || !b.element) return 0;
                    if (a.element === b.element) return 0;
                    return (a.element.compareDocumentPosition(b.element) & 4) ? -1 : 1;
                });
            }

            // --- Fallback: Legacy Selectors ---
            if (specificItems.length === 0) {
                const legacymessages = document.querySelectorAll('[data-message-author-role]');
                if (legacymessages.length > 0) {
                    legacymessages.forEach((el, index) => {
                        let text = el.innerText.trim().replace(/\s+/g, ' ');
                        if (text.length === 0) return;
                        const role = el.getAttribute('data-message-author-role') || 'model';
                        const id = this._hash(text + index);
                        specificItems.push({ id: id, role: role, text: text.substring(0, 50) });
                    });
                }
            }

            // --- Diff Check & Render ---
            // Simplified dedupe logic (seenIds already handled most of it)
            const finalItems = [];
            const finalSeenIds = new Set();

            specificItems.forEach(item => {
                // Remove 'element' ref before sending to UI to avoid circular structure issues (if sent via messaging) uses memory
                const { element, ...cleanItem } = item;

                if (finalSeenIds.has(cleanItem.id)) return;
                if (cleanItem.role === 'user' && cleanItem.text.length < 2) return;

                finalSeenIds.add(cleanItem.id);
                finalItems.push(cleanItem);
            });

            const currentHash = this.items.map(i => i.id).join(',');
            const newHash = finalItems.map(i => i.id).join(',');

            this._updateDocumentTitle(finalItems);

            if (currentHash !== newHash) {
                this.items = finalItems;
                this.ui.render(finalItems);

                // Also broadcast for Side Panel
                Utils.sendMessage({
                    action: G_ACTIONS.TIMELINE_UPDATE,
                    data: finalItems
                });
            }
        }

        destroy() {
            // Placeholder for future cleanup
        }
    }

    const TAB_TITLE_IGNORE_LIST = ['Gemini', 'Gemini Advanced', 'Chats', 'New Chat'];
    const ROUTE_TITLE_RULES = [
        { pattern: /\/settings/, title: 'Settings', source: 'route:settings' },
        { pattern: /\/app\/?$/, title: 'New Chat', source: 'route:new-chat' }
    ];
    const DEFAULT_ROUTE_TITLE = { title: 'Gemini', source: 'route:default' };

    function extractConversationTitleFromPage() {
        let titleEl = document.querySelector('h1, [data-test-id="conversation-title"], [data-testid="conversation-title"]');

        if (!titleEl) {
            const candidates = Array.from(document.querySelectorAll('header button, header [role="button"], .top-bar button'));
            const topCandidates = candidates.filter(el => {
                const rect = el.getBoundingClientRect();
                return rect.top < 100 && rect.height > 20 && el.innerText.trim().length > 2;
            });

            if (topCandidates.length > 0) {
                titleEl = topCandidates.reduce((prev, curr) =>
                    curr.innerText.length > prev.innerText.length ? curr : prev
                );
            }
        }

        if (!titleEl) {
            const h2s = Array.from(document.querySelectorAll('h2, h3'));
            titleEl = h2s.find(el => {
                const rect = el.getBoundingClientRect();
                return rect.top < 150 && rect.left > 100;
            });
        }

        if (titleEl && titleEl.offsetHeight > 0) {
            const text = titleEl.innerText.trim().split('\n')[0].trim();
            if (text.length > 1 && !TAB_TITLE_IGNORE_LIST.includes(text)) {
                return text;
            }
        }

        return '';
    }

    // ==================== Module: Title Monitor ====================

    class TitleMonitor {
        constructor() {
            this.domPreferredTitle = '';
            this.fallbackTitle = '';
            this.lastAppliedTitle = '';
            this.lastUrl = location.href;
            this.observer = null;
            this.isEnforcing = false;
            this.intervalId = null;
            this.isDestroyed = false;
        }

        init() {
            // Observe the <title> tag for changes
            const titleElement = document.querySelector('title');
            if (titleElement) {
                this.observer = new MutationObserver(this._onTitleChange.bind(this));
                this.observer.observe(titleElement, { childList: true });
            }

            this._syncDomTitle();

            // Periodic Heartbeat Check (Crucial for aggressive SPAs)
            this.intervalId = setInterval(() => {
                if (!Utils.isContextValid()) {
                    this.destroy();
                    return;
                }
                this._enforce();
            }, 2000);

            window.geminiTitleMonitor = this;
        }

        setDesiredTitle(title) {
            const normalized = (title || '').trim();
            if (this.fallbackTitle === normalized) return;
            this.fallbackTitle = normalized;
            if (normalized) {
                console.log('[Gemini Helper] Fallback Title set to:', normalized);
            } else {
                console.log('[Gemini Helper] Fallback Title cleared');
            }
            this._enforce();
        }

        _onTitleChange(mutations) {
            if (this.isEnforcing) return;
            this._enforce();
        }

        _getRouteFallbackTitle() {
            const path = location.pathname.toLowerCase();

            const matchedRule = ROUTE_TITLE_RULES.find((rule) => rule.pattern.test(path));
            if (matchedRule) {
                return matchedRule;
            }

            return DEFAULT_ROUTE_TITLE;
        }

        _syncRouteState() {
            if (location.href === this.lastUrl) return;

            console.log('[Gemini Helper] Route changed, clearing title cache:', location.pathname);
            this.lastUrl = location.href;
            this.domPreferredTitle = '';
            this.fallbackTitle = '';
            this.lastAppliedTitle = '';
        }

        _resolveTargetTitle() {
            if (this.domPreferredTitle) {
                return { title: this.domPreferredTitle, source: 'conversation' };
            }

            if (this.fallbackTitle) {
                return { title: this.fallbackTitle, source: 'timeline-fallback' };
            }

            return this._getRouteFallbackTitle();
        }

        _syncDomTitle() {
            const domTitle = extractConversationTitleFromPage();
            if (domTitle && domTitle !== this.domPreferredTitle) {
                this.domPreferredTitle = domTitle;
                console.log('[Gemini Helper] Conversation Title detected:', domTitle);
            } else if (!domTitle && this.domPreferredTitle) {
                this.domPreferredTitle = '';
            }
        }

        _enforce() {
            this._syncRouteState();
            this._syncDomTitle();

            const { title: targetTitle, source } = this._resolveTargetTitle();
            if (document.title === targetTitle) return;

            this.isEnforcing = true;
            document.title = targetTitle;
            if (this.lastAppliedTitle !== targetTitle) {
                console.log('[Gemini Helper] Tab title applied:', targetTitle, `(${source})`);
            }
            this.lastAppliedTitle = targetTitle;
            setTimeout(() => { this.isEnforcing = false; }, 0);
        }

        destroy() {
            if (this.isDestroyed) return;
            this.isDestroyed = true;

            if (this.observer) {
                this.observer.disconnect();
                this.observer = null;
            }
            if (this.intervalId) {
                clearInterval(this.intervalId);
                this.intervalId = null;
            }
            if (window.geminiTitleMonitor === this) {
                window.geminiTitleMonitor = null;
            }
        }
    }

    // ==================== Module: Mode Switcher ====================

    class ModeSwitcher {
        constructor() {
            this.targetMode = null; // null = disabled, 'thinking' | 'pro' | 'fast'
            this.applied = false;
            this.maxRetries = 20;
            this.retryInterval = 500;
            this.lastUrl = location.href;
            this._urlCheckInterval = null;
        }

        init() {
            if (!Utils.isContextValid()) return;
            chrome.storage.local.get([G_SETTINGS.DEFAULT_MODE], (result) => {
                this.targetMode = result[G_SETTINGS.DEFAULT_MODE] || null;
                if (this.targetMode && this.targetMode !== 'disabled') {
                    this._waitAndSwitch(0);
                    this._watchNavigation();
                }
            });

            // Listen for storage changes so user doesn't need to reload
            chrome.storage.onChanged.addListener((changes) => {
                if (changes[G_SETTINGS.DEFAULT_MODE]) {
                    this.targetMode = changes[G_SETTINGS.DEFAULT_MODE].newValue || null;
                }
            });
        }

        _watchNavigation() {
            // SPA navigation detection via URL polling
            this._urlCheckInterval = setInterval(() => {
                if (location.href !== this.lastUrl) {
                    this.lastUrl = location.href;
                    this.applied = false;
                    if (this.targetMode && this.targetMode !== 'disabled') {
                        // Small delay to let the new page render the mode picker
                        setTimeout(() => this._waitAndSwitch(0), 1000);
                    }
                }
            }, 500);
        }

        _waitAndSwitch(attempt) {
            if (this.applied || attempt >= this.maxRetries) return;

            var btn = document.querySelector('[data-test-id="bard-mode-menu-button"]');
            if (!btn) {
                setTimeout(() => this._waitAndSwitch(attempt + 1), this.retryInterval);
                return;
            }

            // Check if already on the target mode
            var currentText = (btn.textContent || '').trim().toLowerCase();
            if (currentText.includes(this.targetMode)) {
                this.applied = true;
                console.log('[Gemini Helper] Mode already set to:', this.targetMode);
                return;
            }

            // Click to open menu
            btn.click();
            this._selectMode(0);
        }

        _selectMode(attempt) {
            var testId = 'bard-mode-option-' + this.targetMode;
            var option = document.querySelector('[data-test-id="' + testId + '"]');
            if (option) {
                option.click();
                this.applied = true;
                console.log('[Gemini Helper] Mode switched to:', this.targetMode);
            } else if (attempt < 10) {
                // Menu items may not be rendered yet, retry
                setTimeout(() => this._selectMode(attempt + 1), 200);
            } else {
                // Give up, close menu
                document.body.click();
                console.warn('[Gemini Helper] Mode option not found:', testId);
            }
        }

        destroy() {
            this.applied = true;
            if (this._urlCheckInterval) {
                clearInterval(this._urlCheckInterval);
                this._urlCheckInterval = null;
            }
        }
    }

    // ==================== Main Class: GeminiAssistant ====================

    class GeminiAssistant {
        constructor() {
            this.stateMonitor = new StateMonitor();
            this.markdownPatcher = new MarkdownPatcher();
            this.uiEnhancer = new UIEnhancer();
            this.titleMonitor = new TitleMonitor();
            this.modeSwitcher = new ModeSwitcher();

            this.timelineUI = new TimelineUI();
            this.timelineScanner = new TimelineScanner(this.timelineUI);

            this.observer = null;
            this.isDestroyed = false;
        }

        init() {
            this._syncSettings();
            this.uiEnhancer.init();
            this.titleMonitor.init();
            this.modeSwitcher.init();

            this.timelineUI.init();
            this.timelineScanner.init();

            this._initObserver();
            this._initMessageListener();

            // Initial check
            this.stateMonitor.check();
            this.markdownPatcher.fix(); // Initial full scan

            console.log('[Gemini Helper] Initialized');
        }

        destroy() {
            if (this.isDestroyed) return;
            this.isDestroyed = true;

            if (this.observer) {
                this.observer.disconnect();
                this.observer = null;
            }

            this.uiEnhancer.destroy();
            this.titleMonitor.destroy();
            this.modeSwitcher.destroy();
            this.timelineUI.destroy();
            this.stateMonitor.destroy();
            this.markdownPatcher.destroy();
            this.timelineScanner.destroy();

            // Downgraded to debug level to prevent unnecessary user concern
            console.debug('[Gemini Helper] Extension context invalidated, stopped all listeners and timers.');
        }

        _initObserver() {
            // Performance optimization: prioritize 'main', fallback to 'body'
            const target = document.querySelector('main') || document.body;

            this.observer = new MutationObserver((mutations) => {
                if (!Utils.isContextValid()) {
                    this.destroy();
                    return;
                }

                // 1. State Monitor
                this.stateMonitor.check();
                // 2. Markdown Patcher
                this.markdownPatcher.fix(mutations);

                // 3. Timeline Scan
                let hasChildChange = false;
                for (const m of mutations) {
                    if (m.type === 'childList') {
                        hasChildChange = true;
                        break;
                    }
                }
                if (hasChildChange) {
                    this.timelineScanner.scan();
                }
            });

            this.observer.observe(target, {
                childList: true,
                subtree: true,
                attributes: true,
                // Performance optimization: only listen to attributes affecting UI layout/state
                attributeFilter: ['aria-label', 'class', 'style']
            });
            console.log(`[Gemini Helper] Performance optimized: fine-grained listening on ${target.tagName} started`);
        }

        _syncSettings() {
            if (!Utils.isContextValid()) return;

            chrome.storage.local.get([G_SETTINGS.SCROLL_ENABLED, G_SETTINGS.NOTIFY_ENABLED], (result) => {
                if (!Utils.isContextValid() || this.isDestroyed) return;

                // Notify scroll-blocker
                window.postMessage({
                    type: G_ACTIONS.MSG_SCROLL_TOGGLE,
                    enabled: result[G_SETTINGS.SCROLL_ENABLED] !== false
                }, '*');
            });
        }

        _initMessageListener() {
            if (!Utils.isContextValid()) return;
            chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
                if (message.action === G_ACTIONS.TOGGLE_SCROLL) {
                    window.postMessage({ type: G_ACTIONS.MSG_SCROLL_TOGGLE, enabled: message.enabled }, '*');
                    sendResponse({ success: true });
                }
                return true;
            });
        }

    }

    // ==================== Initialization ====================

    const assistant = new GeminiAssistant();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => assistant.init());
    } else {
        assistant.init();
    }

})();

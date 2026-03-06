/**
 * Gemini Helper - Content Script Main Entry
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
    const { CONFIG, Utils } = globalThis.GeminiHelperShared;
    const { TimelineUI, TimelineScanner } = globalThis.GeminiHelperTimeline;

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
            if (!Utils.isPrimaryGeminiFrame()) return;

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
                const threeDots = Utils.queryFirst(CONFIG.SELECTORS.THREE_DOTS_BUTTON, bar);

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
            const threeDots = Utils.queryFirst(CONFIG.SELECTORS.THREE_DOTS_BUTTON, actionBar);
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
    const { TitleMonitor, ModeSwitcher } = globalThis.GeminiHelperTitleMode;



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

            chrome.storage.local.get([G_SETTINGS.SCROLL_ENABLED], (result) => {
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
                    return false;
                }

                return false;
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

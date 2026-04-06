/**
 * Gemini Helper - Shared injector config and utilities
 */

(function () {
    'use strict';

    const CONFIG = {
        SELECTORS: {
            STOP_BUTTON: [
                'button[aria-label="Stop responding"]',
                'button[aria-label="Stop response"]',
                'button[data-test-id="stop-button"]',
                'button[data-testid="stop-button"]',
                'button[mattooltip*="Stop"]'
            ],
            ERROR_MSG: [
                '[role="alert"]',
                '.error-message',
                '.snackbar'
            ],
            RESPONSE_CONTAINER: [
                '[data-message-author-role="model"]',
                '[data-message-author-role="assistant"]',
                '.model-response-text',
                '.response-container',
                'message-content'
            ],
            STRUCTURED_MESSAGE: '[data-message-author-role]',
            USER_MESSAGE: [
                '[data-message-author-role="user"]',
                '[data-message-author-role="human"]',
                'user-query'
            ],
            MODEL_MESSAGE: [
                '[data-message-author-role="model"]',
                '[data-message-author-role="assistant"]',
                '.model-response-text',
                'message-content'
            ],
            SCROLL_CONTAINER_CANDIDATES: [
                '[data-message-author-role]',
                'message-content',
                '.model-response-text',
                'user-query'
            ],
            ACTION_BAR: [
                '.message-actions',
                '[data-test-id="message-actions"]',
                '[data-test-id="message-actions-container"]',
                '[data-test-id="message-actions-buttons"]',
                '[role="toolbar"]'
            ],
            ACTION_BAR_EXTRA: [
                '.more-menu-button-container'
            ],
            THREE_DOTS_BUTTON: [
                'button[data-test-id="more-menu-button"]',
                'button[data-testid="more-menu-button"]',
                'button[aria-label*="more options"]',
                'button[aria-haspopup="menu"]'
            ],
            QUILLBOT_BUTTON: 'button[aria-label*="QuillBot"], button[title*="QuillBot"], .quillbot-button',
            LISTEN_BUTTON: [
                'button[data-test-id="text-to-speech"]',
                'button[data-testid="text-to-speech"]',
                'button[aria-label="Text to speech"]',
                'button[aria-label="Listen"]',
                '[role="menuitem"][data-test-id*="speech"]',
                '[role="menuitem"][data-testid*="speech"]'
            ],
            TITLE: [
                '[data-test-id="conversation-title"]',
                '[data-testid="conversation-title"]',
                'header h1',
                'main h1'
            ],
            TITLE_FALLBACK: [
                'header h2',
                'main h2',
                'main h3'
            ],
            MODE_MENU_BUTTON: [
                '[data-test-id="bard-mode-menu-button"]',
                '[data-testid="bard-mode-menu-button"]',
                'button[data-test-id*="mode"]',
                'button[data-testid*="mode"]'
            ],
            MODE_OPTION: [
                '[data-test-id="bard-mode-option-%MODE%"]',
                '[data-testid="bard-mode-option-%MODE%"]',
                '[role="menuitemradio"]',
                '[role="option"]',
                '[role="menuitem"]'
            ],
            SIDEBAR_CONVERSATIONS: [
                'conversations-list[data-test-id="all-conversations"]',
                'conversations-list[data-testid="all-conversations"]',
                'conversations-list'
            ],
            SIDEBAR_ROW_PRIMARY: [
                'side-nav-entry-button',
                'conversation-item'
            ],
            SIDEBAR_ROW_FALLBACK: [
                '[class*="side-nav-entry"]',
                '[data-test-id*="conversation"]',
                '[data-testid*="conversation"]',
                '[role="listitem"]',
                'a',
                'button'
            ],
            SIDEBAR_MENU_CONTAINER: [
                '.mat-mdc-menu-content',
                '.mat-mdc-menu-panel',
                '[role="menu"]'
            ],
            SIDEBAR_MENU_ITEM: [
                'button[role="menuitem"]',
                '.mat-mdc-menu-item',
                '[role="menuitem"]'
            ],
            SIDEBAR_MENU_DELETE_ITEM: [
                'button[role="menuitem"][data-test-id^="delete-"]',
                'button[role="menuitem"][data-testid^="delete-"]',
                '.mat-mdc-menu-item[data-test-id^="delete-"]',
                '.mat-mdc-menu-item[data-testid^="delete-"]'
            ],
            DELETE_DIALOG: [
                'mat-dialog-container',
                '.mat-mdc-dialog-container',
                '[role="dialog"]'
            ],
            DELETE_CONFIRM: [
                'button[data-test-id^="confirm-"]',
                'button[data-testid^="confirm-"]'
            ],
            DELETE_CANCEL: [
                'button[data-test-id^="cancel-"]',
                'button[data-testid^="cancel-"]'
            ]
        },
        MODE_LABELS: {
            fast: ['fast', 'flash'],
            thinking: ['thinking', 'think'],
            pro: ['pro']
        },
        CONVERSATION_ID_ATTRIBUTES: [
            'data-conversation-id',
            'data-id',
            'data-conversation-key',
            'data-test-id',
            'data-testid'
        ],
        ERROR_KEYWORDS: G_CONSTANTS.ERROR_KEYWORDS || ['error', 'failed']
    };

    // ==================== Utilities ====================

    const Utils = {
        debounce(func, wait) {
            let timeout;
            const debounced = function (...args) {
                clearTimeout(timeout);
                timeout = setTimeout(() => func.apply(this, args), wait);
            };
            debounced.cancel = () => {
                clearTimeout(timeout);
                timeout = null;
            };
            return debounced;
        },

        isElementVisible(el) {
            if (!el) return false;
            const style = window.getComputedStyle(el);
            return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
        },

        isTopFrame() {
            try {
                return window.self === window.top;
            } catch (error) {
                return false;
            }
        },

        isExtensionEmbeddedFrame() {
            try {
                const ancestorOrigins = location.ancestorOrigins;
                if (!ancestorOrigins || ancestorOrigins.length !== 1) return false;

                return ancestorOrigins[0].startsWith('chrome-extension://');
            } catch (error) {
                return false;
            }
        },

        isPrimaryGeminiFrame() {
            return this.isTopFrame() || this.isExtensionEmbeddedFrame();
        },

        queryFirst(selectors, root = document) {
            const selectorList = Array.isArray(selectors) ? selectors : [selectors];
            for (const selector of selectorList) {
                if (!selector) continue;
                const el = root.querySelector(selector);
                if (el) return el;
            }
            return null;
        },

        queryAll(selectors, root = document) {
            const selectorList = Array.isArray(selectors) ? selectors : [selectors];
            const results = [];
            const seen = new Set();

            selectorList.forEach((selector) => {
                if (!selector) return;
                root.querySelectorAll(selector).forEach((el) => {
                    if (seen.has(el)) return;
                    seen.add(el);
                    results.push(el);
                });
            });

            return results;
        },

        replaceSelectorTokens(selectors, replacements = {}) {
            const selectorList = Array.isArray(selectors) ? selectors : [selectors];
            return selectorList.map((selector) => {
                if (!selector) return selector;

                return Object.entries(replacements).reduce((output, [token, value]) => {
                    return output.replaceAll(token, value);
                }, selector);
            });
        },

        getActionBarSelectors(extraSelectors = []) {
            return [
                ...CONFIG.SELECTORS.ACTION_BAR,
                ...extraSelectors
            ];
        },

        normalizeText(text) {
            return String(text || '').trim().replace(/\s+/g, ' ');
        },

        getElementText(el) {
            return this.normalizeText(el?.innerText || '');
        },

        previewText(text, maxLength = 50) {
            return (text || '').substring(0, maxLength);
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
        },

        findModeMenuButton(root = document) {
            return this.queryFirst(CONFIG.SELECTORS.MODE_MENU_BUTTON, root);
        },

        findModeOption(mode, root = document) {
            const labels = CONFIG.MODE_LABELS[mode] || [mode];
            const modeSelectors = this.replaceSelectorTokens(CONFIG.SELECTORS.MODE_OPTION, {
                '%MODE%': mode
            });

            const directMatch = this.queryFirst(
                modeSelectors.filter((selector) => selector.includes(`option-${mode}`)),
                root
            );
            if (directMatch) return directMatch;

            return this.queryAll(modeSelectors, root).find((element) => {
                if (!this.isElementVisible(element)) return false;

                const text = this.normalizeText(element.textContent).toLowerCase();
                const meta = [
                    element.getAttribute('data-test-id') || '',
                    element.getAttribute('data-testid') || '',
                    element.getAttribute('aria-label') || ''
                ].join(' ').toLowerCase();

                return labels.some((label) => text.includes(label) || meta.includes(label));
            }) || null;
        }
    };

    const NavigationWatcher = (() => {
        const listeners = new Set();
        let intervalId = null;
        let currentUrl = location.href;

        function notify(nextUrl, previousUrl) {
            listeners.forEach((listener) => {
                try {
                    listener(nextUrl, previousUrl);
                } catch (error) {
                    console.error('[Gemini Helper] Navigation listener failed:', error);
                }
            });
        }

        function poll() {
            const nextUrl = location.href;
            if (nextUrl === currentUrl) return;

            const previousUrl = currentUrl;
            currentUrl = nextUrl;
            notify(nextUrl, previousUrl);
        }

        function start() {
            if (intervalId || listeners.size === 0) return;
            intervalId = setInterval(poll, 500);
        }

        function stop() {
            if (intervalId && listeners.size === 0) {
                clearInterval(intervalId);
                intervalId = null;
            }
        }

        return {
            subscribe(listener) {
                listeners.add(listener);
                start();
                return () => this.unsubscribe(listener);
            },
            unsubscribe(listener) {
                listeners.delete(listener);
                stop();
            },
            currentUrl() {
                return currentUrl;
            }
        };
    })();

    const TAB_TITLE_IGNORE_LIST = ['Gemini', 'Gemini Advanced', 'Chats', 'New Chat'];
    const ROUTE_TITLE_RULES = [
        { pattern: /\/settings/, title: 'Settings', source: 'route:settings' },
        { pattern: /\/app\/?$/, title: 'New Chat', source: 'route:new-chat' }
    ];
    const DEFAULT_ROUTE_TITLE = { title: 'Gemini', source: 'route:default' };

    function extractConversationTitleFromPage() {
        let titleEl = Utils.queryFirst(CONFIG.SELECTORS.TITLE);

        if (!titleEl) {
            const fallbackCandidates = Utils.queryAll(CONFIG.SELECTORS.TITLE_FALLBACK).filter((el) => {
                const rect = el.getBoundingClientRect();
                return rect.top < 160 && rect.left > 80 && !el.closest('button, [role="button"]');
            });

            if (fallbackCandidates.length > 0) {
                titleEl = fallbackCandidates[0];
            }
        }

        if (titleEl && titleEl.offsetHeight > 0) {
            const text = Utils.normalizeText(titleEl.innerText).split('\n')[0].trim();
            if (text.length > 1 && !TAB_TITLE_IGNORE_LIST.includes(text)) {
                return text;
            }
        }

        return '';
    }

    globalThis.GeminiHelperShared = {
        CONFIG,
        MODE_LABELS: CONFIG.MODE_LABELS,
        Utils,
        NavigationWatcher,
        TAB_TITLE_IGNORE_LIST,
        ROUTE_TITLE_RULES,
        DEFAULT_ROUTE_TITLE,
        extractConversationTitleFromPage
    };
})();

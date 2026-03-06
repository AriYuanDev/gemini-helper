/**
 * Gemini Helper - Title and mode managers
 */

(function () {
    'use strict';

    const {
        Utils,
        CONFIG,
        MODE_LABELS,
        ROUTE_TITLE_RULES,
        DEFAULT_ROUTE_TITLE,
        extractConversationTitleFromPage
    } = globalThis.GeminiHelperShared;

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
            if (!Utils.isTopFrame()) return;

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
            this._storageListener = null;
        }

        init() {
            if (!Utils.isContextValid() || !Utils.isPrimaryGeminiFrame()) return;

            chrome.storage.local.get([G_SETTINGS.DEFAULT_MODE], (result) => {
                this._setTargetMode(result[G_SETTINGS.DEFAULT_MODE] || null, { immediate: true });
            });

            if (!this._storageListener) {
                this._storageListener = (changes, areaName) => {
                    if (areaName !== 'local' || !changes[G_SETTINGS.DEFAULT_MODE]) return;
                    this._setTargetMode(changes[G_SETTINGS.DEFAULT_MODE].newValue || null, { immediate: true });
                };
                chrome.storage.onChanged.addListener(this._storageListener);
            }
        }

        _isModeEnabled(mode) {
            return !!mode && mode !== 'disabled';
        }

        _setTargetMode(mode, { immediate = false } = {}) {
            this.targetMode = this._isModeEnabled(mode) ? mode : null;
            this.applied = false;
            this.lastUrl = location.href;

            if (!this.targetMode) {
                this._stopWatchingNavigation();
                return;
            }

            this._watchNavigation();
            if (immediate) {
                this._scheduleSwitch();
            }
        }

        _scheduleSwitch(delay = 0) {
            setTimeout(() => {
                if (!this.targetMode) return;
                this._waitAndSwitch(0);
            }, delay);
        }

        _watchNavigation() {
            if (this._urlCheckInterval) return;

            this._urlCheckInterval = setInterval(() => {
                if (location.href !== this.lastUrl) {
                    this.lastUrl = location.href;
                    this.applied = false;
                    if (this.targetMode) {
                        this._scheduleSwitch(1000);
                    }
                }
            }, 500);
        }

        _stopWatchingNavigation() {
            if (!this._urlCheckInterval) return;

            clearInterval(this._urlCheckInterval);
            this._urlCheckInterval = null;
        }

        _waitAndSwitch(attempt) {
            if (!this.targetMode || this.applied || attempt >= this.maxRetries) return;

            const button = Utils.queryFirst([
                '[data-test-id="bard-mode-menu-button"]',
                '[data-testid="bard-mode-menu-button"]'
            ]);
            if (!button || !Utils.isElementVisible(button)) {
                setTimeout(() => this._waitAndSwitch(attempt + 1), this.retryInterval);
                return;
            }

            const labels = MODE_LABELS[this.targetMode] || [this.targetMode];
            const currentText = Utils.normalizeText(button.textContent).toLowerCase();
            if (labels.some((label) => currentText.includes(label))) {
                this.applied = true;
                console.log('[Gemini Helper] Mode already set to:', this.targetMode);
                return;
            }

            button.click();
            this._selectMode(0);
        }

        _selectMode(attempt) {
            if (!this.targetMode) return;

            const option = Utils.queryFirst([
                `[data-test-id="bard-mode-option-${this.targetMode}"]`,
                `[data-testid="bard-mode-option-${this.targetMode}"]`
            ]);
            if (option && Utils.isElementVisible(option)) {
                option.click();
                this.applied = true;
                console.log('[Gemini Helper] Mode switched to:', this.targetMode);
            } else if (attempt < 10) {
                setTimeout(() => this._selectMode(attempt + 1), 200);
            } else {
                document.body.click();
                console.warn('[Gemini Helper] Mode option not found:', this.targetMode);
            }
        }

        destroy() {
            this.applied = true;
            this._stopWatchingNavigation();

            if (this._storageListener && Utils.isContextValid()) {
                chrome.storage.onChanged.removeListener(this._storageListener);
            }
            this._storageListener = null;
        }
    }

    globalThis.GeminiHelperTitleMode = {
        TitleMonitor,
        ModeSwitcher
    };
})();

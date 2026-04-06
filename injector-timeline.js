/**
 * Gemini Helper - Timeline UI and scanner
 */

(function () {
    'use strict';

    const { CONFIG, Utils, extractConversationTitleFromPage } = globalThis.GeminiHelperShared;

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
            this.initialScanTimeoutId = null;
            this.isDestroyed = false;

            // Expanded Deny List
            this.DENY_LIST = G_CONSTANTS.TIMELINE_DENY_LIST || [];
        }

        _roleFromMessageElement(el) {
            const role = (el.getAttribute('data-message-author-role') || '').toLowerCase();
            return role === 'user' || role === 'human' ? 'user' : 'model';
        }

        _scanStructuredMessages(items, seenIds) {
            const nodes = Array.from(document.querySelectorAll(CONFIG.SELECTORS.STRUCTURED_MESSAGE));
            if (nodes.length === 0) return false;

            nodes.forEach((el) => {
                if (el.offsetHeight === 0) return;

                const text = Utils.getElementText(el);
                if (text.length < 2) return;

                const role = this._roleFromMessageElement(el);
                const stableId = this._ensureStableId(el, text, role);
                this._pushTimelineItem(items, seenIds, stableId, role, text, el);
            });

            return items.length > 0;
        }

        init() {
            this.initialScanTimeoutId = setTimeout(() => {
                this.initialScanTimeoutId = null;
                if (!Utils.isContextValid() || this.isDestroyed) {
                    this.destroy();
                    return;
                }
                this._scan();
            }, 2000);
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

        _pushTimelineItem(items, seenIds, id, role, text, element = null) {
            if (seenIds.has(id)) return;

            items.push({
                id,
                role,
                text: Utils.previewText(text),
                element
            });
            seenIds.add(id);
        }

        // Helper: Find the nearest User Query associated with a Model Response
        _findUserNeighbor(modelEl) {
            const MAX_ANCESTOR_DEPTH = 12; // Maximum levels to traverse upward
            let curr = modelEl;

            // Search up to MAX_ANCESTOR_DEPTH levels up
            for (let i = 0; i < MAX_ANCESTOR_DEPTH; i++) {
                if (!curr || curr.tagName === 'BODY' || curr.tagName === 'MAIN') break;

                // 1. Check explicit Custom Tag Sibling pattern
                if (curr.previousElementSibling && (curr.previousElementSibling.tagName === 'USER-QUERY' || this._roleFromMessageElement(curr.previousElementSibling) === 'user')) {
                    const uq = curr.previousElementSibling;
                    const rawText = Utils.getElementText(uq);
                    if (!this._isDenied(rawText)) {
                        return { element: uq, text: rawText };
                    }
                }

                // 2. BFS/Linear sibling search (Backwards)
                let prev = curr.previousElementSibling;
                let siblingsChecked = 0;
                while (prev && siblingsChecked < 5) {
                    const candidateText = Utils.getElementText(prev);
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
            if (this.isDestroyed || !Utils.isContextValid()) {
                this.destroy();
                return;
            }

            const specificItems = [];
            const seenIds = new Set(); // Track added IDs to prevent duplicates in current pass

            if (this._scanStructuredMessages(specificItems, seenIds)) {
                const finalItems = [];
                const finalSeenIds = new Set();

                specificItems.forEach(item => {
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
                    Utils.sendMessage({ action: G_ACTIONS.TIMELINE_UPDATE, data: finalItems });
                }
                return;
            }

            // --- Pass 1: Model-Centric Scan ---
            const rawCandidates = Utils.queryAll(CONFIG.SELECTORS.MODEL_MESSAGE);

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

                        this._pushTimelineItem(specificItems, seenIds, userId, 'user', userNeighbor.text, userNeighbor.element);
                    }

                    // 2. Process Model Response itself
                    const text = Utils.getElementText(el);
                    if (this._isDenied(text)) return; // Skip noise

                    const stableId = this._ensureStableId(el, text, 'model');

                    this._pushTimelineItem(specificItems, seenIds, stableId, 'model', text, el);
                });
            }

            // --- Pass 2: Standalone User Query Scan (Catch Pending/Orphaned Queries) ---
            const allUserQueries = Utils.queryAll(CONFIG.SELECTORS.USER_MESSAGE);
            if (allUserQueries.length > 0) {
                // We mainly care about the LAST one, but let's be robust and check all 
                // meaningful ones that might have been missed (e.g. if Model Response was totally hidden)
                allUserQueries.forEach(uq => {
                    const text = Utils.getElementText(uq);
                    if (this._isDenied(text)) return;

                    const userId = this._ensureStableId(uq, text, 'user');

                    if (!uq.id) uq.id = userId;
                    this._pushTimelineItem(specificItems, seenIds, userId, 'user', text, uq);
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
                        const text = Utils.getElementText(el);
                        if (text.length === 0) return;
                        const role = el.getAttribute('data-message-author-role') || 'model';
                        const id = this._hash(text + index);
                        this._pushTimelineItem(specificItems, seenIds, id, role, text);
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
            if (this.isDestroyed) return;
            this.isDestroyed = true;

            if (this.initialScanTimeoutId) {
                clearTimeout(this.initialScanTimeoutId);
                this.initialScanTimeoutId = null;
            }

            this.scan.cancel?.();
        }
    }

    globalThis.GeminiHelperTimeline = {
        TimelineUI,
        TimelineScanner
    };
})();

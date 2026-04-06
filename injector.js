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
            this.check.cancel?.();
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

    class SidebarBulkDeleteController {
        constructor() {
            this.selectionMode = false;
            this.selectedConversationKeys = new Set();
            this.isDeleting = false;
            this.toolbar = null;
            this.overlayRoot = null;
            this.status = { message: '', tone: 'info' };
            this.statusTimeoutId = null;
            this.boundDocumentClick = this._handleDocumentClick.bind(this);
            this.boundToolbarClick = this._handleToolbarClick.bind(this);
        }

        _isDebugEnabled() {
            return Boolean(window.__GEMINI_HELPER_DEBUG_BULK_DELETE__);
        }

        _debugLog(label, payload) {
            if (!this._isDebugEnabled()) return;
            console.log(`[Gemini Helper][BulkDelete] ${label}`, payload);
        }

        _describeIdentity(identity) {
            if (!identity) return null;
            return {
                key: identity.key || '',
                title: identity.title || '',
                href: identity.href || '',
                dataId: identity.dataId || '',
                index: typeof identity.index === 'number' ? identity.index : null
            };
        }

        _describeRow(row, index = null) {
            if (!row) return null;

            const identity = this._getConversationIdentity(row, index);
            return {
                ...this._describeIdentity(identity),
                isConnected: !!row.isConnected,
                text: this._getConversationTitle(row),
                tagName: row.tagName,
                className: typeof row.className === 'string' ? row.className : ''
            };
        }

        init() {
            if (!Utils.isPrimaryGeminiFrame()) return;
            document.addEventListener('click', this.boundDocumentClick, true);
            this.sync();
        }

        destroy() {
            document.removeEventListener('click', this.boundDocumentClick, true);
            if (this.toolbar) {
                this.toolbar.removeEventListener('click', this.boundToolbarClick);
                this.toolbar.remove();
                this.toolbar = null;
            }
            if (this.overlayRoot) {
                this.overlayRoot.remove();
                this.overlayRoot = null;
            }
            if (this.statusTimeoutId) {
                clearTimeout(this.statusTimeoutId);
                this.statusTimeoutId = null;
            }
            this._cleanupRows();
            this.selectionMode = false;
            this.selectedConversationKeys.clear();
            this.isDeleting = false;
        }

        sync() {
            const list = this._getConversationList();
            if (!list) {
                this._exitSelectionMode();
                this.isDeleting = false;
                this.status = { message: '', tone: 'info' };
                this._removeToolbar();
                this._cleanupRows();
                this._clearOverlayEntries();
                return;
            }

            this._ensureToolbar(list);
            this._syncRows(list);
            this._updateToolbar();
        }

        _getConversationList() {
            return Utils.queryFirst(CONFIG.SELECTORS.SIDEBAR_CONVERSATIONS);
        }

        _getConversationRows(list) {
            if (!list) return [];

            const anchorRows = Array.from(list.querySelectorAll('a[href*="/app/"]'))
                .filter((row) => this._isConversationAnchorRow(row, list));
            if (anchorRows.length > 0) {
                return anchorRows;
            }

            const primaryRows = Utils.queryAll(CONFIG.SELECTORS.SIDEBAR_ROW_PRIMARY, list)
                .filter((row) => this._isConversationRow(row, list));
            if (primaryRows.length > 0) {
                return primaryRows;
            }

            const selectorFallbackRows = Utils.queryAll(CONFIG.SELECTORS.SIDEBAR_ROW_FALLBACK, list)
                .filter((row) => this._isConversationRow(row, list));
            if (selectorFallbackRows.length > 0) {
                return selectorFallbackRows;
            }

            return [];
        }

        _isConversationAnchorRow(row, list) {
            if (!row || !list.contains(row)) return false;
            if (row.closest('.top-action-list, .desktop-controls')) return false;

            const href = row.getAttribute('href') || '';
            if (!href || !/\/app\//.test(href)) return false;

            const rect = row.getBoundingClientRect();
            const listRect = list.getBoundingClientRect();
            const title = this._getConversationTitle(row);
            const hasReadableText = title.length > 0 && title.length <= 180;
            const maxAllowedWidth = Math.max(220, listRect.width + 32);

            if (['Chats', 'New chat', 'Scheduled actions', 'Gems', 'My stuff'].includes(title)) {
                return false;
            }

            return hasReadableText
                && rect.width >= Math.min(140, maxAllowedWidth)
                && rect.width <= maxAllowedWidth
                && rect.height >= 24
                && rect.height <= 120
                && rect.bottom >= listRect.top - 8
                && rect.top <= listRect.bottom + 8;
        }

        _isConversationRow(row, list) {
            if (!row || row === list || !list.contains(row)) return false;
            if (row.closest('.top-action-list, .desktop-controls')) return false;

            const rect = row.getBoundingClientRect();
            const listRect = list.getBoundingClientRect();
            const text = this._getConversationTitle(row);

            if (['Chats', 'New chat', 'Scheduled actions', 'Gems', 'My stuff'].includes(text)) {
                return false;
            }

            return text.length > 0
                && text.length <= 180
                && rect.width >= 140
                && rect.width <= Math.max(220, listRect.width + 32)
                && rect.height >= 24
                && rect.height <= 120
                && rect.bottom >= listRect.top - 8
                && rect.top <= listRect.bottom + 8;
        }

        _getConversationTitle(row) {
            return Utils.normalizeText(row?.innerText || '').split('\n')[0] || '';
        }

        _getConversationAnchor(row) {
            return row?.matches('a[href]') ? row : row?.querySelector('a[href]');
        }

        _getConversationDataId(row) {
            return CONFIG.CONVERSATION_ID_ATTRIBUTES
                .map((name) => row?.getAttribute(name))
                .find(Boolean) || '';
        }

        _getConversationIdentity(row, index) {
            const anchor = this._getConversationAnchor(row);
            const href = anchor?.getAttribute('href') || '';
            const dataId = this._getConversationDataId(row);
            const title = this._getConversationTitle(row);
            const key = href || dataId || `${title}::${index}`;

            return { key, title, href, dataId, index };
        }

        _ensureToolbar(list) {
            const host = list.parentElement || list;

            if (!this.toolbar || !this.toolbar.isConnected) {
                this.toolbar = document.createElement('div');
                this.toolbar.id = 'gemini-helper-bulk-delete-toolbar';
                this.toolbar.addEventListener('click', this.boundToolbarClick);
            }

            if (this.toolbar.parentElement !== host || this.toolbar.nextElementSibling !== list) {
                host.insertBefore(this.toolbar, list);
            }

            this._ensureOverlayRoot(list);
        }

        _ensureOverlayRoot(list) {
            if (!list) return;

            if (!this.overlayRoot || !this.overlayRoot.isConnected) {
                this.overlayRoot = document.createElement('div');
                this.overlayRoot.id = 'gemini-helper-batch-checkbox-layer';
            }

            if (this.overlayRoot.parentElement !== document.body) {
                document.body.appendChild(this.overlayRoot);
            }
        }

        _removeToolbar() {
            if (!this.toolbar) return;
            this.toolbar.removeEventListener('click', this.boundToolbarClick);
            this.toolbar.remove();
            this.toolbar = null;
        }

        _syncRows(list) {
            const rows = this._getConversationRows(list);
            const activeKeys = new Set();

            rows.forEach((row, index) => {
                const identity = this._getConversationIdentity(row, index);
                row.dataset.geminiHelperConversationKey = identity.key;
                row.dataset.geminiHelperConversationTitle = identity.title;
                activeKeys.add(identity.key);

                if (this.selectionMode) {
                    this._decorateRow(row, identity);
                } else {
                    this._resetRow(row);
                }
            });

            this._syncOverlayPositions(list, rows);

            this.selectedConversationKeys = new Set(
                Array.from(this.selectedConversationKeys).filter((key) => activeKeys.has(key))
            );

            document.querySelectorAll('.gemini-helper-batch-row').forEach((row) => {
                if (!list.contains(row)) {
                    this._resetRow(row);
                }
            });
        }

        _decorateRow(row, identity) {
            row.classList.add('gemini-helper-batch-row');
            row.classList.toggle('gemini-helper-selected', this.selectedConversationKeys.has(identity.key));

            const wrap = this._ensureRowOverlay(row, identity.key);

            const checkbox = wrap.querySelector('.gemini-helper-batch-checkbox');
            const isSelected = this.selectedConversationKeys.has(identity.key);
            checkbox.setAttribute('aria-checked', isSelected ? 'true' : 'false');
            checkbox.classList.toggle('checked', isSelected);
            checkbox.disabled = this.isDeleting;

            if (!checkbox.dataset.bound) {
                wrap.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                });

                checkbox.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const key = wrap.dataset.rowKey;
                    if (!key) return;

                    if (this.selectedConversationKeys.has(key)) {
                        this.selectedConversationKeys.delete(key);
                    } else {
                        this.selectedConversationKeys.add(key);
                    }

                    const currentRow = document.querySelector(`[data-gemini-helper-conversation-key="${CSS.escape(key)}"]`);
                    if (currentRow) {
                        currentRow.classList.toggle('gemini-helper-selected', this.selectedConversationKeys.has(key));
                    }
                    checkbox.setAttribute('aria-checked', this.selectedConversationKeys.has(key) ? 'true' : 'false');
                    checkbox.classList.toggle('checked', this.selectedConversationKeys.has(key));
                    this._updateToolbar();
                });

                checkbox.dataset.bound = 'true';
            }
        }

        _ensureRowOverlay(row, key) {
            if (!this.overlayRoot) {
                this._ensureOverlayRoot(this._getConversationList());
            }

            let wrap = this.overlayRoot?.querySelector(`.gemini-helper-batch-checkbox-wrap[data-row-key="${CSS.escape(key)}"]`);
            if (!wrap) {
                wrap = document.createElement('div');
                wrap.className = 'gemini-helper-batch-checkbox-wrap';
                wrap.dataset.rowKey = key;
                wrap.innerHTML = '<button type="button" class="gemini-helper-batch-checkbox" role="checkbox" aria-checked="false" aria-label="Select conversation"></button>';
                this.overlayRoot.appendChild(wrap);
            }

            row.dataset.geminiHelperOverlayBound = key;
            return wrap;
        }

        _syncOverlayPositions(list, rows) {
            if (!this.overlayRoot) return;
            const activeKeys = new Set();

            rows.forEach((row, index) => {
                const key = row.dataset.geminiHelperConversationKey || this._getConversationIdentity(row, index).key;
                activeKeys.add(key);

                const wrap = this.overlayRoot.querySelector(`.gemini-helper-batch-checkbox-wrap[data-row-key="${CSS.escape(key)}"]`);
                if (!wrap) return;

                if (!this.selectionMode) {
                    wrap.style.display = 'none';
                    return;
                }

                const rowRect = row.getBoundingClientRect();
                if (!this._isRowVisibleWithinList(row, list)) {
                    wrap.style.display = 'none';
                    return;
                }

                wrap.style.display = 'flex';
                wrap.style.top = `${rowRect.top + (rowRect.height / 2)}px`;
                wrap.style.left = `${Math.max(8, rowRect.left + 10)}px`;
            });

            this.overlayRoot.querySelectorAll('.gemini-helper-batch-checkbox-wrap').forEach((wrap) => {
                if (!activeKeys.has(wrap.dataset.rowKey || '')) {
                    wrap.remove();
                }
            });
        }

        _resetRow(row) {
            row.classList.remove('gemini-helper-batch-row', 'gemini-helper-selected');
            const key = row.dataset.geminiHelperConversationKey || row.dataset.geminiHelperOverlayBound;
            const wrap = key && this.overlayRoot
                ? this.overlayRoot.querySelector(`.gemini-helper-batch-checkbox-wrap[data-row-key="${CSS.escape(key)}"]`)
                : null;
            if (wrap) wrap.remove();
        }

        _cleanupRows() {
            document.querySelectorAll('.gemini-helper-batch-row').forEach((row) => this._resetRow(row));
            this._clearOverlayEntries();
        }

        _clearOverlayEntries() {
            if (!this.overlayRoot) return;
            this.overlayRoot.querySelectorAll('.gemini-helper-batch-checkbox-wrap').forEach((wrap) => wrap.remove());
        }

        _handleDocumentClick(event) {
            if (!this.selectionMode || this.isDeleting) return;
            if (event.target.closest('#gemini-helper-bulk-delete-toolbar')) return;
            if (event.target.closest('.gemini-helper-batch-checkbox-wrap')) return;

            const row = event.target.closest('[data-gemini-helper-conversation-key]');
            if (!row) return;

            event.preventDefault();
            event.stopPropagation();
        }

        _handleToolbarClick(event) {
            const button = event.target.closest('button[data-action]');
            if (!button || button.disabled) return;

            const action = button.dataset.action;
            if (action === 'enter') {
                this.selectionMode = true;
                this.sync();
                return;
            }

            if (action === 'cancel') {
                this._exitSelectionMode();
                this.sync();
                return;
            }

            if (action === 'select-visible') {
                this._selectVisibleRows();
                this._updateToolbar();
                return;
            }

            if (action === 'delete-selected') {
                void this._deleteSelected();
            }
        }

        _updateToolbar() {
            if (!this.toolbar) return;

            const count = this.selectedConversationKeys.size;
            const actions = document.createElement('div');

            if (!this.selectionMode) {
                actions.className = 'gemini-helper-bulk-delete-actions gemini-helper-bulk-delete-actions-idle';
                actions.appendChild(this._createToolbarButton('Batch delete', 'enter', {
                    extraClass: 'gemini-helper-bulk-delete-btn-primary'
                }));
                const idleStatus = this._createToolbarStatus();
                if (idleStatus) actions.appendChild(idleStatus);
                this.toolbar.replaceChildren(actions);
                return;
            }

            actions.className = 'gemini-helper-bulk-delete-actions gemini-helper-bulk-delete-actions-active';

            const countLabel = document.createElement('span');
            countLabel.className = 'gemini-helper-bulk-delete-count';
            countLabel.textContent = `${count} selected`;
            actions.appendChild(countLabel);

            actions.appendChild(this._createToolbarButton('Select visible', 'select-visible', {
                disabled: this.isDeleting
            }));
            actions.appendChild(this._createToolbarButton('Cancel', 'cancel', {
                disabled: this.isDeleting
            }));
            actions.appendChild(this._createToolbarButton(
                this.isDeleting ? 'Deleting…' : 'Delete selected',
                'delete-selected',
                {
                    disabled: count === 0 || this.isDeleting,
                    extraClass: 'gemini-helper-bulk-delete-btn-danger'
                }
            ));

            const activeStatus = this._createToolbarStatus();
            if (activeStatus) actions.appendChild(activeStatus);

            this.toolbar.replaceChildren(actions);
        }

        _createToolbarButton(label, action, { disabled = false, extraClass = '' } = {}) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `gemini-helper-bulk-delete-btn ${extraClass}`.trim();
            button.dataset.action = action;
            button.disabled = disabled;
            button.textContent = label;
            return button;
        }

        _createToolbarStatus() {
            if (!this.status.message) return null;

            const status = document.createElement('span');
            status.className = `gemini-helper-bulk-delete-status gemini-helper-bulk-delete-status-${this.status.tone}`;
            status.textContent = this.status.message;
            return status;
        }

        _setStatus(message, tone = 'info', duration = 4500) {
            this.status = { message, tone };
            this._updateToolbar();

            if (this.statusTimeoutId) {
                clearTimeout(this.statusTimeoutId);
                this.statusTimeoutId = null;
            }

            if (duration > 0) {
                this.statusTimeoutId = setTimeout(() => {
                    this.status = { message: '', tone: 'info' };
                    this._updateToolbar();
                }, duration);
            }
        }

        _exitSelectionMode() {
            this.selectionMode = false;
            this.selectedConversationKeys.clear();
            this._cleanupRows();
        }

        _selectVisibleRows() {
            const list = this._getConversationList();
            const rows = this._getConversationRows(list).filter((row) => this._isRowVisibleWithinList(row, list));
            rows.forEach((row, index) => {
                const key = row.dataset.geminiHelperConversationKey || this._getConversationIdentity(row, index).key;
                this.selectedConversationKeys.add(key);
            });
            this.sync();
        }

        _collectSelectedConversations() {
            const list = this._getConversationList();
            const rows = this._getConversationRows(list);

            return rows.map((row, index) => {
                const identity = this._getConversationIdentity(row, index);
                return { ...identity };
            }).filter((item) => this.selectedConversationKeys.has(item.key));
        }

        async _deleteSelected() {
            if (this.isDeleting) return;

            const selected = this._collectSelectedConversations();
            if (selected.length === 0) {
                this._setStatus('⚠ Please select at least one conversation first.', 'warning');
                return;
            }

            const confirmed = window.confirm(`Delete ${selected.length} selected conversation${selected.length === 1 ? '' : 's'}? This cannot be undone.`);
            if (!confirmed) return;

            this.isDeleting = true;
            this._setStatus(`Deleting ${selected.length} conversation${selected.length === 1 ? '' : 's'}…`, 'info', 0);
            this.sync();

            let successCount = 0;
            const failed = [];

            for (const snapshot of selected) {
                this._debugLog('delete-start', this._describeIdentity(snapshot));
                const deleted = await this._deleteConversation(snapshot);
                if (deleted) {
                    successCount += 1;
                    this.selectedConversationKeys.delete(snapshot.key);
                    this._debugLog('delete-success', this._describeIdentity(snapshot));
                } else {
                    const currentRow = this._findConversationRowBySnapshot(snapshot);
                    if (currentRow) {
                        const list = this._getConversationList();
                        const rows = this._getConversationRows(list);
                        const failedIdentity = this._getConversationIdentity(currentRow, rows.indexOf(currentRow));
                        failed.push(failedIdentity);
                        this._debugLog('delete-failed-rematched', {
                            snapshot: this._describeIdentity(snapshot),
                            rematched: this._describeIdentity(failedIdentity)
                        });
                    } else {
                        failed.push(snapshot);
                        this._debugLog('delete-failed-no-rematch', this._describeIdentity(snapshot));
                    }
                }
            }

            this.isDeleting = false;

            if (failed.length === 0) {
                this._exitSelectionMode();
                this.sync();
                this._setStatus(`✓ ${successCount} conversation${successCount === 1 ? '' : 's'} deleted.`, 'success');
                return;
            }

            this.selectionMode = true;
            this.selectedConversationKeys = new Set(failed.map((item) => item.key));
            this.sync();
            this._setStatus(`${successCount > 0 ? '✓ ' + successCount + ' deleted, ' : ''}${failed.length} failed — please retry.`, successCount > 0 ? 'warning' : 'error', 7000);
        }

        async _deleteConversation(snapshot) {
            const row = this._findConversationRowBySnapshot(snapshot);
            if (!row) return false;

            this._debugLog('delete-row-found', {
                snapshot: this._describeIdentity(snapshot),
                row: this._describeRow(row, snapshot.index)
            });

            row.scrollIntoView({ block: 'nearest' });

            const trigger = await this._resolveMenuTrigger(row);
            if (!trigger) return false;

            const menuSnapshot = this._captureVisibleElements(CONFIG.SELECTORS.SIDEBAR_MENU_CONTAINER);
            trigger.click();

            const menuContainer = await this._waitForNewElement(
                () => this._getVisibleElements(CONFIG.SELECTORS.SIDEBAR_MENU_CONTAINER)
                    .filter((container) => !container.closest('.mat-mdc-snack-bar-container, .mdc-snackbar')),
                menuSnapshot,
                2500,
                120
            ) || this._getLatestVisibleMenuContainer();
            if (!menuContainer) return false;

            const deleteItem = this._findDeleteMenuItem(menuContainer);
            if (!deleteItem) return false;

            const dialogSnapshot = this._captureVisibleElements(CONFIG.SELECTORS.DELETE_DIALOG);
            deleteItem.click();

            const dialog = await this._waitForNewElement(
                () => this._getVisibleElements(CONFIG.SELECTORS.DELETE_DIALOG)
                    .filter((candidate) => /delete chat/i.test(Utils.getElementText(candidate)) || Utils.getElementText(candidate).includes('Delete')),
                dialogSnapshot,
                3000,
                120
            ) || this._getLatestVisibleDeleteDialog();
            if (!dialog) return false;

            const confirmButton = this._findDeleteConfirmButton(dialog);
            if (!confirmButton) return false;

            confirmButton.click();

            let lastSeenSignature = '';
            const removed = await this._waitFor(() => {
                const nextRow = this._findConversationRowBySnapshot(snapshot, { allowTitleFallback: false });
                if (nextRow) {
                    const nextIdentity = this._getConversationIdentity(nextRow, null);
                    const signature = JSON.stringify({
                        href: nextIdentity.href || '',
                        dataId: nextIdentity.dataId || '',
                        title: nextIdentity.title || '',
                        isConnected: !!nextRow.isConnected
                    });

                    if (signature !== lastSeenSignature) {
                        lastSeenSignature = signature;
                        this._debugLog('delete-still-matched', {
                            snapshot: this._describeIdentity(snapshot),
                            matched: this._describeRow(nextRow)
                        });
                    }
                } else if (lastSeenSignature !== 'gone') {
                    lastSeenSignature = 'gone';
                    this._debugLog('delete-row-gone', this._describeIdentity(snapshot));
                }
                return !nextRow || !nextRow.isConnected;
            }, 5000, 160);

            if (!removed) {
                this._debugLog('delete-timeout', this._describeIdentity(snapshot));
            }

            return !!removed;
        }

        _findConversationRowBySnapshot(snapshot, { allowTitleFallback = true } = {}) {
            const list = this._getConversationList();
            const rows = this._getConversationRows(list);

            if (!rows.length) return null;

            if (snapshot.href) {
                const hrefMatch = rows.find((row) => {
                    const anchor = this._getConversationAnchor(row);
                    return anchor?.getAttribute('href') === snapshot.href;
                });
                if (hrefMatch) return hrefMatch;
            }

            if (!snapshot.href && snapshot.dataId) {
                const dataMatches = rows.filter((row) => this._getConversationDataId(row) === snapshot.dataId);
                if (dataMatches.length === 1) {
                    return dataMatches[0];
                }

                if (dataMatches.length > 1) {
                    this._debugLog('identity-ambiguous-data-id', {
                        snapshot: this._describeIdentity(snapshot),
                        matches: dataMatches.map((row) => this._describeRow(row, rows.indexOf(row)))
                    });
                }
            }

            if (!allowTitleFallback) {
                return null;
            }

            const titleMatches = rows.filter((row) => this._getConversationTitle(row) === snapshot.title);
            if (titleMatches.length === 0) return null;
            if (titleMatches.length === 1) return titleMatches[0];

            return titleMatches.sort((left, right) => {
                const leftIndex = rows.indexOf(left);
                const rightIndex = rows.indexOf(right);
                return Math.abs(leftIndex - snapshot.index) - Math.abs(rightIndex - snapshot.index);
            })[0];
        }

        async _resolveMenuTrigger(row) {
            let trigger = this._findMenuTriggerInRow(row) || this._findNearbyMenuTrigger(row);
            if (trigger) return trigger;

            for (let attempt = 0; attempt < 5; attempt += 1) {
                this._pokeRow(row);
                await this._sleep(120);
                trigger = this._findMenuTriggerInRow(row) || this._findNearbyMenuTrigger(row);
                if (trigger) return trigger;
            }

            return null;
        }

        _pokeRow(row) {
            const rect = row.getBoundingClientRect();
            const options = {
                bubbles: true,
                cancelable: true,
                clientX: Math.max(rect.left + 8, rect.right - 18),
                clientY: rect.top + (rect.height / 2)
            };

            ['mouseenter', 'mouseover', 'mousemove', 'pointerenter', 'pointermove'].forEach((type) => {
                row.dispatchEvent(new MouseEvent(type, options));
            });
        }

        _findMenuTriggerInRow(row) {
            const candidates = Array.from(row.querySelectorAll('button, [role="button"], [aria-haspopup="menu"], .mat-mdc-icon-button, .mat-mdc-menu-trigger'));
            return this._rankMenuTriggers(candidates, row)[0] || null;
        }

        _findNearbyMenuTrigger(row) {
            const rowRect = row.getBoundingClientRect();
            const candidates = Array.from(document.querySelectorAll('button, [role="button"], [aria-haspopup="menu"], .mat-mdc-icon-button, .mat-mdc-menu-trigger'))
                .filter((candidate) => {
                    const rect = candidate.getBoundingClientRect();
                    const centerY = rect.top + (rect.height / 2);
                    return rect.width > 0
                        && rect.height > 0
                        && centerY >= rowRect.top - 8
                        && centerY <= rowRect.bottom + 8
                        && rect.left >= rowRect.left + (rowRect.width * 0.5)
                        && rect.right <= rowRect.right + 80;
                });

            return this._rankMenuTriggers(candidates, row)[0] || null;
        }

        _rankMenuTriggers(candidates, row) {
            const rowRect = row.getBoundingClientRect();

            return candidates
                .map((candidate) => {
                    const rect = candidate.getBoundingClientRect();
                    const meta = [
                        candidate.getAttribute('aria-label') || '',
                        candidate.getAttribute('data-test-id') || '',
                        candidate.getAttribute('data-testid') || '',
                        typeof candidate.className === 'string' ? candidate.className : ''
                    ].join(' ').toLowerCase();

                    let score = 0;
                    if (candidate.getAttribute('aria-haspopup') === 'menu') score += 40;
                    if (/menu|more|option|trigger/.test(meta)) score += 25;
                    if (/icon/.test(meta)) score += 10;
                    if (rect.width <= 56 && rect.height <= 56) score += 10;
                    if ((rect.left + (rect.width / 2)) > rowRect.left + (rowRect.width * 0.6)) score += 15;
                    if (!Utils.getElementText(candidate)) score += 5;
                    if (candidate.closest('.gemini-helper-batch-checkbox-wrap')) score -= 100;

                    return { candidate, score };
                })
                .filter((item) => item.score > 0)
                .sort((left, right) => right.score - left.score)
                .map((item) => item.candidate);
        }

        _findDeleteMenuItem(container) {
            if (!container) return null;

            const bySelector = Utils.queryFirst(CONFIG.SELECTORS.SIDEBAR_MENU_DELETE_ITEM, container);
            if (bySelector && this._isOverlayVisible(bySelector)) {
                return bySelector;
            }

            return Utils.queryAll(CONFIG.SELECTORS.SIDEBAR_MENU_ITEM, container)
                .find((item) => this._isOverlayVisible(item) && /^delete$/i.test(Utils.getElementText(item))) || null;
        }

        _findDeleteConfirmButton(dialog) {
            if (!dialog) return null;

            const bySelector = Utils.queryFirst(CONFIG.SELECTORS.DELETE_CONFIRM, dialog);
            if (bySelector && this._isOverlayVisible(bySelector)) {
                return bySelector;
            }

            return Array.from(dialog.querySelectorAll('button, [role="button"]'))
                .find((button) => this._isOverlayVisible(button) && /^delete$/i.test(Utils.getElementText(button))) || null;
        }

        _getVisibleElements(selectors) {
            return Utils.queryAll(selectors)
                .filter((element) => this._isOverlayVisible(element));
        }

        _captureVisibleElements(selectors) {
            return new Set(this._getVisibleElements(selectors));
        }

        _getLatestVisibleMenuContainer() {
            return this._getVisibleElements(CONFIG.SELECTORS.SIDEBAR_MENU_CONTAINER)
                .filter((container) => !container.closest('.mat-mdc-snack-bar-container, .mdc-snackbar'))
                .reverse()[0] || null;
        }

        _getLatestVisibleDeleteDialog() {
            return this._getVisibleElements(CONFIG.SELECTORS.DELETE_DIALOG)
                .filter((dialog) => /delete chat/i.test(Utils.getElementText(dialog)) || Utils.getElementText(dialog).includes('Delete'))
                .reverse()[0] || null;
        }

        async _waitForNewElement(factory, existingSet, timeout = 2000, interval = 120) {
            const deadline = Date.now() + timeout;
            while (Date.now() < deadline) {
                const elements = factory();
                const next = elements.find((element) => !existingSet.has(element));
                if (next) return next;
                await this._sleep(interval);
            }
            return null;
        }

        _isOverlayVisible(element) {
            if (!element || !Utils.isElementVisible(element)) return false;
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        }

        _isRowVisibleWithinList(row, list) {
            if (!row || !list) return false;
            const rowRect = row.getBoundingClientRect();
            const listRect = list.getBoundingClientRect();

            return rowRect.width > 0
                && rowRect.height > 0
                && rowRect.bottom >= listRect.top
                && rowRect.top <= listRect.bottom;
        }

        _sleep(delay) {
            return new Promise((resolve) => setTimeout(resolve, delay));
        }

        async _waitFor(factory, timeout = 2000, interval = 120) {
            const deadline = Date.now() + timeout;
            while (Date.now() < deadline) {
                const result = factory();
                if (result) return result;
                await this._sleep(interval);
            }
            return null;
        }
    }

    class UIEnhancer {
        constructor() {
            this.config = {
                scrollBtn: true,
                scrollBlockerEnabled: true
            };
            this.intervalId = null;
            this.listenIntervalId = null;
            this.sidebarBulkDelete = new SidebarBulkDeleteController();
            this.isDestroyed = false;
        }

        init() {
            if (!Utils.isPrimaryGeminiFrame()) return;

            if (this.config.scrollBtn) this._injectScrollButton();
            this._injectScrollToggleButton();
            this._hideDisclaimers();
            this.sidebarBulkDelete.init();

            // Periodically inject Listen buttons as action bars are dynamically loaded
            this.intervalId = setInterval(() => {
                if (!Utils.isContextValid()) {
                    this.destroy();
                    return;
                }
                this._injectListenButtons();
                this._hideDisclaimers();
                this.sidebarBulkDelete.sync();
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
            this.sidebarBulkDelete.destroy();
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
            const actionBars = Utils.queryAll(
                Utils.getActionBarSelectors(CONFIG.SELECTORS.ACTION_BAR_EXTRA)
            );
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

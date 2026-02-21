/**
 * Gemini Helper - Global constants
 */

const G_SETTINGS = {
    SCROLL_ENABLED: 'scrollBlockerEnabled',
    NOTIFY_ENABLED: 'notificationEnabled',
    DEFAULT_MODE: 'defaultMode'
};

const G_ACTIONS = {
    // --- Runtime messaging ---
    TOGGLE_SCROLL: 'toggleScroll',     // Toggle scroll blocker (Options -> Content)
    TOGGLE_NOTIFY: 'toggleNotification', // Toggle notifications (Options -> Background)
    SHOW_NOTIFY: 'showNotification',   // Request notification (Content -> Background)
    GET_STATUS: 'getStatus',           // Fetch settings state (Options/Content -> Background)

    // --- Cross-world messaging (window.postMessage) ---
    MSG_SCROLL_TOGGLE: 'GEMINI_SCROLL_TOGGLE', // Tell MAIN world script to toggle

    // --- UI updates ---
    TIMELINE_UPDATE: 'GEMINI_TIMELINE_UPDATE', // Timeline scan update (Content -> SidePanel)

    // --- Generation gating ---
    GEN_STARTED: 'GEMINI_GEN_STARTED', // Generation start (Content -> Background)
    GEN_FINISHED: 'GEMINI_GEN_FINISHED' // Generation end (Content -> Background)
};

const G_CONSTANTS = {
    TIMELINE_DENY_LIST: [
        'Show thinking', 'Hide thinking', 'View other drafts', 'Regenerate',
        'Online search', 'Custom Gem', 'Python', 'Sources', 'Related content',
        'google_logo', 'Show drafts',
        'Gemini said', 'You said', 'Model said'
    ],
    ERROR_KEYWORDS: ['Network error', 'Retry', 'error', 'failed'],
    GEN_DURATION_THRESHOLD: 1000 // ms
};

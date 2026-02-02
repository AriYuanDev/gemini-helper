/**
 * Gemini 助手 - 全局常量定义
 */

const G_SETTINGS = {
    SCROLL_ENABLED: 'scrollBlockerEnabled',
    NOTIFY_ENABLED: 'notificationEnabled',
    MY_STUFF_HIDE: 'myStuffHideEnabled'
};

const G_ACTIONS = {
    // --- 跨组件通信 (Chrome Runtime Message) ---
    TOGGLE_SCROLL: 'toggleScroll',     // 切换滚动拦截开关 (Options -> Content)
    TOGGLE_NOTIFY: 'toggleNotification', // 切换通知开关 (Options -> Background)
    TOGGLE_MY_STUFF: 'toggleMyStuffHide', // 切换 My Stuff 隐藏状态 (Options -> Content)
    SHOW_NOTIFY: 'showNotification',   // 请求显示通知 (Content -> Background)
    GET_STATUS: 'getStatus',           // 获取当前设置状态 (Options/Content -> Background)

    // --- 跨 World 通信 (window.postMessage) ---
    MSG_SCROLL_TOGGLE: 'GEMINI_SCROLL_TOGGLE', // 通知 MAIN world 脚本切换拦截

    // --- 界面更新 ---
    TIMELINE_UPDATE: 'GEMINI_TIMELINE_UPDATE' // 时间轴扫描更新 (Content -> SidePanel)
};

const G_CONSTANTS = {
    TIMELINE_DENY_LIST: [
        'Show thinking', 'Hide thinking', 'View other drafts', 'Regenerate',
        '联网查询', 'Custom Gem', 'Python', 'Sources', 'Related content',
        'google_logo', 'Show drafts'
    ],
    ERROR_KEYWORDS: ['网络错误', 'Network error', '重试', 'Retry', '出错', 'error', '失败', 'failed'],
    GEN_DURATION_THRESHOLD: 1000 // ms
};

// 后台脚本环境判断 (Service Worker 不直接输出到全局)
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { G_SETTINGS, G_ACTIONS, G_CONSTANTS };
}

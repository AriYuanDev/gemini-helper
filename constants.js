/**
 * Gemini 助手 - 全局常量定义
 */

const G_SETTINGS = {
    SCROLL_ENABLED: 'scrollBlockerEnabled',
    NOTIFY_ENABLED: 'notificationEnabled',
    MY_STUFF_HIDE: 'myStuffHideEnabled'
};

const G_ACTIONS = {
    // 跨组件通信 (Chrome Runtime Message)
    TOGGLE_SCROLL: 'toggleScroll',
    TOGGLE_NOTIFY: 'toggleNotification',
    TOGGLE_MY_STUFF: 'toggleMyStuffHide',
    SHOW_NOTIFY: 'showNotification',
    GET_STATUS: 'getStatus',

    // 跨 World 通信 (window.postMessage)
    MSG_SCROLL_TOGGLE: 'GEMINI_SCROLL_TOGGLE',

    // 界面更新
    TIMELINE_UPDATE: 'GEMINI_TIMELINE_UPDATE'
};

// 后台脚本环境判断 (Service Worker 不直接输出到全局)
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { G_SETTINGS, G_ACTIONS };
}

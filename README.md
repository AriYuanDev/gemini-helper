# Gemini 助手 Chrome Extension

> 为 Google Gemini 提供生成完成通知和滚动阻止功能的 Chrome 扩展

## 📋 目录

- [功能特性](#功能特性)
- [安装方法](#安装方法)
- [技术架构](#技术架构)
- [文件说明](#文件说明)
- [核心实现](#核心实现)
- [配置选项](#配置选项)

---

## 功能特性

| 功能 | 描述 |
|------|------|
| 🔔 **生成完成通知** | AI 回复生成完毕后发送桌面系统通知，包含前 30 字摘要 |
| 🛑 **阻止自动滚动** | 阻止 Gemini 在生成内容时强制跳转到底部 |
| 👁️ **隐藏 My Stuff** | 隐藏侧边栏 My Stuff 区域，可点击展开/收起 |
| ⚙️ **独立开关控制** | 通过 Popup 面板可单独启用/禁用各功能 |
| 📱 **后台通知支持** | 即使切换到其他标签页，通知也能正常弹出 |
| ❌ **错误检测** | 检测网络错误并发送失败通知 |
| 📝 **Markdown 修复** | 修复部分 bold 语法 (`**text**`) 未正确渲染的问题 |
| ⬇️ **一键到底** | 右下角悬浮按钮，支持一键滚动到页面底部 |
| 🖼️ **侧边栏支持** | 完美支持 Gemini Quick Open 等侧边栏嵌入式插件 |
| ⚡ **性能优化** | 零开销滚动拦截，丝滑流畅 |

---

## 安装方法

1. 克隆或下载此项目
2. 打开 Chrome 浏览器，访问 `chrome://extensions/`
3. 开启右上角 **"开发者模式"**
4. 点击 **"加载已解压的扩展程序"**
5. 选择 `Gemini Reminder` 文件夹

---

## 技术架构

```
┌─────────────────────────────────────────────────────────────┐
│                      Chrome Extension                        │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  ┌─────────────┐    postMessage     ┌──────────────────┐   │
│  │ MAIN World  │◄──────────────────►│  Content Script  │   │
│  │  scroll-    │                    │   injector.js    │   │
│  │  blocker.js │                    └────────┬─────────┘   │
│  └─────────────┘                             │              │
│       ▲                                      │              │
│       │ 重写 scrollIntoView                  │ sendMessage  │
│       │ 重写 scrollTo                        ▼              │
│  ┌────┴────────┐                    ┌──────────────────┐   │
│  │  Gemini     │                    │  Service Worker  │   │
│  │  页面 DOM   │                    │  background.js   │   │
│  └─────────────┘                    └────────┬─────────┘   │
│                                              │              │
│                                              ▼              │
│                                     ┌──────────────────┐   │
│                                     │  chrome.         │   │
│                                     │  notifications   │   │
│                                     └──────────────────┘   │
│                                                              │
│  ┌─────────────────────────────────────────────────────┐   │
│  │                    Popup UI                          │   │
│  │  ┌─────────────────┐  ┌─────────────────┐           │   │
│  │  │ 🛑 滚动阻止 [✓] │  │ 🔔 通知提醒 [✓] │           │   │
│  │  └─────────────────┘  └─────────────────┘           │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

### 运行环境

| 组件 | 运行环境 | 说明 |
|------|----------|------|
| scroll-blocker.js | MAIN World | 直接修改 `Element.prototype` |
| injector.js | Isolated World | 标准 Content Script 环境 |
| background.js | Service Worker | 独立后台进程 |
| popup.html/js | Extension Context | 弹出窗口 |

---

## 文件说明

```
Gemini Reminder/
├── manifest.json       # Manifest V3 配置文件
├── injector.js         # Content Script (DOM 监测 + 脚本注入)
├── scroll-blocker.js   # 滚动 API 拦截 (注入到 MAIN World)
├── background.js       # Service Worker (通知处理)
├── popup.html          # Popup 界面
├── popup.js            # Popup 控制逻辑
└── icons/              # 扩展图标 (16/48/128px)
```

---

## 核心实现

### 1. 滚动拦截 (scroll-blocker.js)

**原理**：在 `document_start` 时机将脚本注入到 MAIN World，重写原生滚动方法。

```javascript
// 保存原始方法
const originalScrollIntoView = Element.prototype.scrollIntoView;

// 重写方法
Element.prototype.scrollIntoView = function(arg) {
  if (shouldBlockScroll() && !isUserTriggered()) {
    return; // 静默拦截
  }
  return originalScrollIntoView.call(this, arg);
};
```

**拦截的方法**：
- `Element.prototype.scrollIntoView`
- `Element.prototype.scrollTo`
- `Element.prototype.scroll`
- `window.scrollTo`
- `window.scroll`

**激活延迟**：页面加载后延迟 2 秒激活，避免影响初始页面定位。

---

### 2. 生成状态监测 (injector.js)

**原理**：使用 `MutationObserver` 监听 DOM 变化，通过检测"停止响应"按钮的出现/消失来判断生成状态。

```javascript
// 状态机
const GenerationState = {
  IDLE: 'idle',          // 空闲
  GENERATING: 'generating' // 生成中
};

// 状态转换
IDLE → GENERATING   // 检测到停止按钮出现
GENERATING → IDLE   // 停止按钮消失 + 新内容出现 → 发送通知
GENERATING → IDLE   // 检测到错误 → 发送失败通知
```

**检测元素**：
```javascript
const STOP_BUTTON_SELECTORS = [
  'button[aria-label="Stop responding"]',
  'button[aria-label="停止响应"]'
];
```

---

### 3. 桌面通知 (background.js)

**原理**：Content Script 通过 `chrome.runtime.sendMessage` 发送消息，Service Worker 调用 `chrome.notifications.create` 创建系统通知。

```javascript
chrome.notifications.create(notificationId, {
  type: 'basic',
  iconUrl: 'icons/icon128.png',
  title: 'Gemini 生成完毕 ✨',
  message: '回复前30字摘要...',
  priority: 2
});
```

---

### 4. 通信机制

| 方向 | 方法 | 用途 |
|------|------|------|
| Content → Background | `chrome.runtime.sendMessage` | 触发通知 |
| Background → Content | `chrome.tabs.sendMessage` | 状态同步 |
| Content → MAIN World | `window.postMessage` | 切换滚动拦截 |
| Popup ↔ Storage | `chrome.storage.local` | 保存设置 |

---

## 配置选项

### 通过 Popup 设置

| 选项 | 默认值 | 说明 |
|------|--------|------|
| 阻止自动滚动 | ✅ 启用 | 阻止生成时强制跳转到底部 |
| 生成完成通知 | ✅ 启用 | 生成完毕后发送桌面通知 |
| 隐藏 My Stuff | ✅ 启用 | 隐藏侧边栏 My Stuff 区域 |

### 内部配置 (scroll-blocker.js)

```javascript
const ACTIVATION_DELAY = 2000;  // 激活延迟 (毫秒)
const DEBUG = false;            // 调试模式
```

---

## 权限说明

| 权限 | 用途 |
|------|------|
| `notifications` | 发送桌面通知 |
| `storage` | 保存用户设置 |
| `activeTab` | 访问当前标签页 |
| `scripting` | 动态注入脚本 |

---

## 许可证

MIT License

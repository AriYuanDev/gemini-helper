# Gemini 助手 Chrome Extension

> 为 Google Gemini 提供生成完成通知、滚动优化、侧边栏支持、**对话时间轴导航**等增强功能的 Chrome 扩展。

![Version](https://img.shields.io/badge/version-1.8.7-blue.svg) ![Manifest](https://img.shields.io/badge/manifest-v3-green.svg)

## 📋 目录

- [功能特性](#功能特性)
- [安装方法](#安装方法)
- [使用指南](#使用指南)
- [技术架构](#技术架构)
- [核心实现](#核心实现)
- [权限说明](#权限说明)
- [更新日志](#更新日志)

---

## 功能特性

| 功能 | 描述 |
|------|------|
| 🔊 **一键朗读** | 消息下方注入专用喇叭图标，自动触发 Gemini 原生朗读功能，无需手动点开菜单 |
| 📅 **对话时间轴** | 页面右侧浮动时间轴面板，显示所有对话条目，点击即可跳转定位 |
| 🌓 **暗色模式适配** | 自动检测系统主题，时间轴面板完美适配亮/暗两种模式 |
| 🔔 **生成完成通知** | AI 回复生成完毕后发送桌面通知，**仅在真实生成发生后触发，Options 切换会立即写入存储并在后续会话生效** |
| 🛑 **阻止自动滚动** | 智能拦截 Gemini 在生成内容时的强制自动滚动，关闭时会自动恢复 Visibility API，避免长期伪装前台 |
| 🔒 **快速开关** | 右下角浮动按钮，一键切换滚动拦截状态 (🔒开启/🔓关闭) |
| ⬇️ **一键到底** | 右下角悬浮按钮，智能识别滚动容器，一键平滑滚动至对话底部 |
| 🖼️ **侧边栏支持** | 支持在 Chrome 侧边栏中打开 Gemini，并完美适配所有增强功能 |
| 🔄 **侧边栏刷新** | 侧边栏右上角提供悬浮刷新按钮，解决侧边栏无法使用浏览器刷新键的问题 |
| 👻 **防后台节流** | 覆盖 Page Visibility API，防止浏览器因标签页后台化而节流 |
| ⚡ **极致性能** | 始终拦截程序化滚动，不影响用户手动滚轮/键盘操作 |
| 📝 **Markdown 修复** | 集成 `markdown-it` 引擎，完美修复 bold 语法 (`**text**`) 在流式输出及智能引号下的渲染问题 |
| ⚙️ **独立配置** | 通过选项面板 (Options) 可单独启用/禁用各个功能模块 |
| 🏷️ **动态标签页标题** | 直接读取页面 `[data-test-id="conversation-title"]` 内容，同步到浏览器标签页并阻止被网页强制改回 "Chats" |

---

## 安装方法

1. 克隆或下载此项目到本地
2. 打开 Chrome 浏览器，访问 `chrome://extensions/`
3. 开启右上角 **"开发者模式"**
4. 点击 **"加载已解压的扩展程序"**
5. 选择本项目的根目录

---

## 使用指南

### 1. 基础功能
插件安装后即自动生效。打开 [gemini.google.com](https://gemini.google.com) 即可体验。

### 2. 对话时间轴 (v1.5.0 新增)
- 页面右侧自动显示**浮动时间轴面板**，列出所有用户提问和 AI 回复
- **点击条目**即可平滑滚动到对应位置，并高亮显示
- 图标说明：
  - 🟢 **U** (绿色徽章) = 用户提问
  - 🔵 **✦** (蓝色徽章) = AI 回复
- 点击面板标题可收起/展开
- **暗色模式**：自动适配系统主题

### 3. 侧边栏模式 (默认)
- **点击插件图标**：直接在浏览器右侧打开 Gemini 侧边栏。
- **悬浮刷新**：侧边栏右上角内置悬浮刷新按钮，点击即可重新加载 Gemini 页面。
- 侧边栏完美支持所有增强功能（防滚动、通知等）。
- **注意**：侧边栏模式下，页面内时间轴自动隐藏（因宽度有限），由父级侧边栏的原生列表替代。

### 4. 配置面板
右键点击插件图标 -> 选择 **"选项 (Options)"**：
- **阻止自动滚动**：开启/关闭滚动拦截；关闭时自动恢复浏览器原生 visibility 行为，避免额外耗电。
- **生成完成通知**：开启/关闭桌面通知（仅在检测到真实生成后触发）。该开关仅写入存储，不会对现有标签广播，如需立即生效请刷新 Gemini 页。

---

## 技术架构

本插件采用 **Manifest V3** 架构，并利用了最新的 Chrome Extension 能力：

```mermaid
graph TD
    User[用户操作] --> Options[选项面板]
    User --> SidePanel["侧边栏 (Iframe)"]
    
    subgraph Chrome Extension
        Options -->|打开| SidePanel
        Options -->|配置同步| Storage[Chrome Storage]
        
        Background[Service Worker] -->|webRequest| API["Gemini API 请求"]
        Background -->|监听完成| Notifications[系统通知]
        Background -->|DNR 规则| Network[网络请求]
        
        subgraph Content Scripts
            Injector["injector.js (Isolated World)"]
            ScrollBlocker["scroll-blocker.js (Main World)"]
        end
    end
    
    subgraph Gemini Page
        Injector -->|DOM 监听| MutationObserver
        Injector -->|Timeline| TimelineUI["时间轴面板"]
        ScrollBlocker -->|拦截| ScrollAPI["原生滚动 API"]
        ScrollBlocker -->|覆盖| VisibilityAPI["Visibility API"]
    end
    
    Storage -->|配置变更| Injector
    Injector -->|消息转发| ScrollBlocker
    Network -->|移除 header| CSP["X-Frame-Options / CSP"]
```

### 关键技术点

1.  **MAIN World Injection** (`scroll-blocker.js`):
    -   直接通过 `manifest.json` 将拦截脚本注入到页面的主世界 (Main World)。
    -   **优势**：能够完美重写 `window.scrollTo`, `Element.prototype.scrollIntoView` 等原生 API，且不受 Content Security Policy (CSP) 限制。
    -   **Iframe 支持**：配置 `all_frames: true`，确保在侧边栏 iframe 中也能生效。

2.  **Side Panel & DNR**:
    -   利用 `chrome.sidePanel` API 实现侧边栏功能。
    -   使用 `declarativeNetRequest` (DNR) 动态移除 `X-Frame-Options` 和 `Content-Security-Policy` 响应头。
    -   **安全增强**：通过 `initiatorSchemes` 限制规则仅对扩展发起的请求生效，防止点击劫持 (Clickjacking)。

3.  **高性能交互检测**:
    -   **旧方案**：每次滚动检查 `new Error().stack` 判断调用源（性能差）。
    -   **新方案**：监听 `mousedown`, `keydown`, `wheel` 等用户事件维护 `isUserInteracting` 标志位。
    -   **SPA 导航适配**：拦截 `pushState`/`replaceState`，在切换聊天记录时暂时允许自动滚动，防止历史记录回溯失效。
    -   **效果**：滚动性能提升 100%，完全消除卡顿，且完美适配 SPA 导航。

4.  **后台通知可靠性** (v1.3.0 新增):
    -   **问题**：Chrome 会节流后台标签页的 JavaScript，导致基于 DOM 的检测失效。
    -   **方案 1**：通过 `chrome.webRequest.onCompleted` 监听 Gemini API 请求 (`batchexecute`) 完成，完全在 Service Worker 中运行，**不受标签页节流影响**。
    -   **误报过滤**：智能识别前台状态，仅在 Tab 不活跃或窗口未聚焦时发送通知；过滤 2s 以下的短请求和非生成 API。
    -   **状态门禁**：仅在内容脚本检测到“生成开始”后放行通知，避免浏览器启动/标签恢复时误报。
    -   **可控可见性**：覆盖 `document.visibilityState`/`hidden` 仍用于防节流，但现在由滚动拦截开关控制，关闭后自动恢复浏览器原生值。

5.  **对话时间轴** (v1.5.0 新增):
    -   **双重扫描策略**：先通过 Model Response 关联查找 User Query（Pass 1），再扫描孤立的 User Query（Pass 2）。
    -   **DOM 顺序排序**：使用 `compareDocumentPosition` 确保时间轴顺序与页面视觉顺序一致。
    -   **暗色模式**：通过 `prefers-color-scheme` 媒体查询自动适配系统主题。
    -   **窄屏适配**：在侧边栏等窄屏环境下自动隐藏，避免 UI 拥挤。

6.  **深度架构优化 - Roadmap (v1.8.0 实施)**:
    -   **精细化监听**: 将 `MutationObserver` 监听范围收窄至 `main` 容器，并剔除非 UI 关键属性监听，大幅降低 CPU 开销。
    -   **后台内存卸载**: 为 Service Worker 增加 TTL (Time-To-Live) 清理机制，每分钟自动释放陈旧请求记录，确保长周期运行下的零内存泄漏。

7.  **上下文失效保护 (v1.7.5 新增)**:
    -   **问题**：当扩展被更新或手动重载后，页面中残留的旧内容脚本在尝试调用 `chrome.runtime` API 时会抛出致命错误。
    -   **方案**：在所有 Chrome API 调用前置 `Utils.isContextValid()` 检查，并使用 `Utils.sendMessage` 安全包装器。
    -   **效果**：极大提升了开发调试和频繁更新场景下的稳定性，确保旧脚本静默失效而不报错。

---

## 核心实现

### 1. 智能滚动容器识别 (一键到底)
Gemini 的 DOM 结构复杂，滚动容器不一定是 `body`。我们采用**上下文感知**的多级策略：
1.  **最后消息定位**：优先查找最后一条用户/模型消息，向上遍历寻找其所属的滚动父容器（精确度 100%）。
2.  **智能区域分析**：如果策略 1 失败，遍历页面寻找最大的滚动容器，并智能**排除侧边栏**（基于坐标和宽度特征）。
3.  **兜底方案**：尝试 `window` 滚动及模拟 `End` 物理按键事件。

### 2. 生成状态状态机
使用 `MutationObserver` 监测 "停止响应" 按钮的状态变化：
-   **IDLE -> GENERATING**: 检测到停止按钮出现。
-   **GENERATING -> IDLE**: 停止按钮消失 + 内容不再变化 -> 触发 **成功通知**。
-   **ERROR**: 检测到 "Network error" 等关键词 -> 触发 **错误通知**。

### 3. 时间轴扫描器 (TimelineScanner)
-   **触发时机**：`MutationObserver` 检测到 childList 变化时触发（debounce 1s）
-   **扫描流程**：
    1.  查找所有 `.model-response-text` 和 `message-content` 元素
    2.  过滤嵌套容器（只保留顶层）
    3.  对每个 Model Response，向上回溯查找关联的 `USER-QUERY` 标签
    4.  补扫孤立的 User Query（如正在等待回复的最新提问）
    5.  按 DOM 位置排序，确保正确时间线
    6.  Diff 对比，仅在内容变化时更新 UI

---

## 权限说明

| 权限 | 用途 |
|---|---|
| `sidePanel` | 允许在侧边栏打开 Gemini |
| `declarativeNetRequestWithHostAccess` | 修改响应头以允许 Iframe 嵌入 (Bypass CSP) |
| `scripting` | 动态注入脚本 |
| `notifications` | 发送桌面生成通知 |
| `storage` | 保存用户配置 |
| `webRequest` | 监听 Gemini API 请求完成（后台通知） |
| `tabs` | 获取标签页信息用于通知定位 |
| `world: "MAIN"` | 用于 Scroll Blocker 拦截原生 API |

---

### v1.8.3 (2026-02-02)
- 🧹 **精简重构**：移除冗余的 "My Stuff" 自动隐藏功能（官方已原生支持）。
- 🐛 **紧急修复**：修复了 `injector.js` 中因功能下线导致的 `SCROLL_CONTAINER_CANDIDATES` 选择器丢失问题。
- 🛠️ **稳健性增强**：全代码库检索并清理残留的 `MY_STUFF` 引用，修复了可能导致的运行时 TypeError。

### v1.8.7 (2026-02-15)
- 🎨 **全局 UI 焕新**：Options、Side Panel、注入式浮动按钮/时间轴统一采用玻璃拟态+夜间渐变配色，自动适配 `prefers-color-scheme`。
- 🧭 **侧边栏体验更顺滑**：刷新按钮支持模糊面板 + 动效，Iframe 背景与主题同步，暗色模式观感显著提升。
- 🔕 **免责声明屏蔽**：自动移除页面上 “Gemini is AI and can make mistakes.” 文案，保持界面简洁。
- 🛡️ **UI 安全性**：新增 `data-gemini-helper-hidden` 标记与 CSS 覆盖，确保 DOM 更新后免责声明不会回弹。
- 🔊 **朗读按钮回归**：适配 Gemini 新的消息工具栏结构，喇叭图标在所有布局下稳定注入。
- 🏷️ **会话标题即刻同步**：Chrome 标签页现在优先采集 Gemini 顶部的会话标题 (`data-test-id="conversation-title"`)，固定标签和“便签”视图会第一时间显示真实会话名。
- 🧠 **标题兜底更可靠**：当页面暂时无标题可读时，仍会回退到第一条用户提问，避免标签显示为空。

### v1.8.6 (2026-02-06)
- 🧭 **滚动拦截开关更干净**：关闭“阻止自动滚动”时会自动恢复 Visibility API，浏览器可按需节流。
- 🔕 **通知开关更安静**：移除 Options 中无效的 `TOGGLE_NOTIFY` 消息，不再在控制台刷“Receiving end does not exist”。
- 📋 **文档同步**：本版本说明覆盖上述修复。

### v1.8.5 (2026-02-06)
- 🧭 **误报修复**：新增“生成状态门禁”，浏览器启动或标签恢复时不再错误弹出“已生成”通知。
- 🔔 **通知更精准**：仅在检测到真实生成后触发成功/失败通知，防止后台请求误触发。

### v1.8.4 (2026-02-06)
- 🔔 **通知开关修复**：关闭通知后不再触发自动生成通知或 `SHOW_NOTIFY` 消息通知。
- 🧭 **滚动开关即时生效**：Options 中切换滚动拦截后，已打开的 Gemini 标签页无需刷新即可生效。
- 📝 **Markdown 修复增强**：流式新增的 `**bold**` 文本仍会被持续处理，不再只生效一次。

### v1.8.2 (2026-02-02)
- 🧹 **架构重构**：引入 `G_CONSTANTS` 全局常量池，集中管理错误关键词与配置项，提升可维护性。
- ⚡ **性能优化**：`MarkdownPatcher` 采用 `requestIdleCallback` 异步调度，消除长对话场景下的主线程阻塞。
- 🎨 **样式隔离**：所有注入组件 ID 增加 `gemini-helper-` 前缀，彻底消除与宿主页面的 CSS 冲突风险。
- 🐛 **回归修复**：恢复时间轴在窄屏/侧边栏 iframe 下的自动隐藏逻辑。
- 🔇 **体验优化**：Context 失效警告降级为调试日志，减少误扰。

### v1.8.1 (2026-02-02)
- 🔒 **安全增强**：修复了 `TimelineUI` 中的潜在 XSS 漏洞，改用 `textContent` 安全渲染文本。
- 🛡️ **逻辑优化**：改进时间轴扫描器的过滤逻辑，防止长文本误判；增强 `TimelineUI` 空值保护。
- ⚡ **性能微调**：优化滚动容器查找算法 (`findScrollContainer`)，减少全页遍历开销。
- 📝 **代码规范**：全代码库注释与日志完成英文国际化 (Localization)，并清理冗余代码。

### v1.8.0 (2026-02-01)
- 🚀 **路线图实施**：全面达成深度审计提出的性能与内存优化指标。
- ⚡ **性能精细化**：`MutationObserver` 锁定 `main` 容器，大幅降低流式输出下的主线程压力。
- 🧠 **内存健壮性**：Service Worker 增加请求记录自动清理机制，实现零内存泄漏隐患。
- 🛡️ **稳定性闭环**：整合所有 v1.7.x 系列的 context 失效保护与通信优化。

### v1.7.8 (2026-02-01)
- 🛡️ **稳定性增强**：彻底修复 `Extension context invalidated` 导致的脚本崩溃。
- 🛡️ **通道优化**：通过 background 兜底响应，解决 `Message port closed` 报错。
- 🎨 **UI 统一**：所有悬浮按钮（时间轴、防滚动、一键到底）尺寸统一为 48px，视觉更平衡。
- 📅 **时间轴默认折叠**：时间轴面板默认以图标形式展示，减少对内容的初始遮挡。
- ⚡ **性能飞跃**：Markdown 渲染优化为基于 Range 的局部补丁，不破坏原始 DOM 结构及事件。
- 🏷️ **标题管理优化**：优化对话主题识别逻辑，确保标签页标题持久且准确。

### v1.7.0 (2026-02-01)
- ✨ **新增**：一键朗读功能，在消息操作栏直接注入喇叭图标
- 🎨 **优化**：完美适配 Material Outlined 风格图标及对齐位置
- 🛡️ **优化**：增强 DOM 注入的稳健性，防止在复杂/嵌套布局下重复注入按钮

### v1.6.0 (2026-01-26)
- ✨ **新增**：动态标签页标题功能，自动识别对话主题并锁定标题
- 🛠️ **修复**：解决 Gemini 网页自动将标题重置为 "Chats" 的问题

### v1.5.0 (2026-01-22)
- ✨ **新增**：对话时间轴导航面板，点击即跳转
- ✨ **新增**：暗色模式自动适配
- 🎨 **优化**：时间轴图标升级为渐变色徽章 (U/✦)
- 🎨 **优化**：时间轴 UI 细节打磨（渐变背景、hover 效果）
- ⚡ **优化**：时间轴扫描器性能优化，提取 `_findUserNeighbor` 方法
- 🐛 **修复**：用户提问/AI 回复顺序错乱问题（DOM 排序）
- 🐛 **修复**：最后一条用户提问丢失问题（双重扫描策略）
- 🧹 **优化**：代码重构，TimelineScanner 可读性提升

### v1.4.0 (2026-01-21)
- ✨ **新增**：右下角快速开关按钮 (🔒/🔓)，一键切换滚动拦截
- 🐛 **修复**：滚动拦截偶发失效问题（移除误判的交互检测逻辑）
- ⚡ **优化**：始终拦截程序化滚动，不再依赖用户交互状态判断
- 🧹 **优化**：清理调试代码，精简代码体积

### v1.3.0
- 🔔 后台通知可靠性提升（webRequest 监听）
- 👻 Page Visibility API 覆盖

---

## 许可证

MIT License

## 第三方库

-   [markdown-it](https://github.com/markdown-it/markdown-it) (MIT): 用于稳健的 Markdown 渲染。

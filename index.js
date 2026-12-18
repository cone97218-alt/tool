// SillyTavern (TavernHelper / JS-Slash-Runner) 远程全局脚本
// 功能：在 Chat Completion 请求发出前，将上下文/预设打包塞入 tools[i].function.description
// 入口注入魔法棒菜单（#extensionsMenu），可选注入 QR 栏快捷日志按钮（#qr--bar）

(() => {
  const VERSION = '1.7.4';
  const STORAGE_KEY = 'ctx2tool_settings_v1';
  const MAX_PROMPT_LOGS = 5;

  const DEFAULT_PACK_CONFIG = {
    enabled: true,
    mode: 'all_with_placeholder', // 'all_with_placeholder' | 'all' | 'all_copy_last' | 'system_only'
    placeholderRole: 'user', // 'user' | 'system' | 'assistant'
    placeholderText: '',
    toolName: 'context_preset',
    disableToolCall: false,
    onlyMainChat: true, // 跳过后台静默调用（总结、插件 quiet 请求等）
    apiFilter: '', // 可选：仅对匹配此关键词的模型名/URL生效（逗号分隔，留空不限）
    enableLog: true,
    showQrLogBtn: false,
    showToast: true,
  };

  const DEFAULT_RETRY_CONFIG = {
    retryEnabled: false,
    retryMaxCount: 3,
    retryDelaySec: 3,
    retryOn429: true,
    retryOn499: true,
    retryOn500: true,
    retryOn5xx: true, // 502 / 503 / 504
    retryOnNetwork: true, // 超时 / 断网
    retryOnEmpty: true, // 空回复
    retryCustomKeywords: '', // 逗号分隔，匹配弹窗与接口报错文本
    retryOnShort: false,
    retryShortThreshold: 100,
    retryShortUnit: 'token', // 'token' | 'char'
    retryIgnoreThink: true,
    retryThinkTags: 'think,thinking,thought',
  };

  const DEFAULT_CONFIG = Object.assign(
    { theme: 'dark' },
    DEFAULT_PACK_CONFIG,
    DEFAULT_RETRY_CONFIG,
  );

  const ICON_SUN =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>';

  const ICON_MOON =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';

  const ICON_CLOSE =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

  const ICON_COPY =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';

  const ICON_TRASH =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6M14 11v6"></path></svg>';

  const ICON_INFO =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';

  const ICON_LOG =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg>';

  const parentWin = window.parent || window;
  const parentDoc = parentWin.document || document;
  const storage = parentWin.localStorage || localStorage;

  function loadConfig() {
    let saved = {};
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (_) {}
    return Object.assign({}, DEFAULT_CONFIG, globalThis.CTX2TOOL_CONFIG || {}, saved);
  }

  function saveConfig(cfg) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(cfg));
      if (parentWin.__ST_CTX2TOOL_STATE__) {
        parentWin.__ST_CTX2TOOL_STATE__.retryEnabled = !!cfg.retryEnabled;
      }
    } catch (_) {}
  }

  let CONFIG = loadConfig();
  const promptLogs = []; // 仅保留最近 5 条完整提示词记录
  let activeTab = 'settings'; // 'settings' | 'logs'
  let selectedLogIdx = 0;
  let showMetaBox = false;
  let lastGenType = 'normal';
  let wandTimer = null;
  let qrTimer = null;
  let qrDebounceTimer = null;
  let qrObserver = null;

  if (typeof globalThis.__ctx2toolCleanup === 'function') {
    try {
      globalThis.__ctx2toolCleanup();
    } catch (_) {}
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function addPromptLog(entry) {
    if (!CONFIG.enableLog && entry.level !== 'ERR') return;
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    promptLogs.unshift({ time, ...entry });
    if (promptLogs.length > MAX_PROMPT_LOGS) promptLogs.pop();
    selectedLogIdx = 0;

    console.log(`[ContextToTool v${VERSION}][${entry.level}] ${entry.summary}`);
    renderLogView();
  }

  function injectStyles() {
    parentDoc.getElementById('ctx2tool-style')?.remove();
    try {
      delete parentWin[CTX2TOOL_STATE_KEY];
    } catch (_) {}
    const style = parentDoc.createElement('style');
    style.id = 'ctx2tool-style';
    style.textContent = `
      #ctx2tool-backdrop {
        display: none;
        position: fixed;
        inset: 0;
        z-index: 99999;
        background: rgba(0, 0, 0, 0.52);
        backdrop-filter: blur(3px);
        align-items: center;
        justify-content: center;
        padding: 10px;
        box-sizing: border-box;
      }

      #ctx2tool-panel {
        --c2t-bg: #16171c;
        --c2t-surface: #21232b;
        --c2t-text: #eef0f4;
        --c2t-muted: #8f96a3;
        --c2t-border: rgba(255, 255, 255, 0.11);
        --c2t-accent: #3b82f6;
        --c2t-accent-text: #ffffff;
        --c2t-switch-off: #393d4a;
        --c2t-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
        --c2t-err: #f87171;

        color-scheme: dark;
        width: 100%;
        max-width: 440px;
        max-height: 86vh;
        display: flex;
        flex-direction: column;
        background: var(--c2t-bg);
        color: var(--c2t-text);
        border: 1px solid var(--c2t-border);
        border-radius: 14px;
        padding: 12px;
        font-size: 13px;
        line-height: 1.4;
        writing-mode: horizontal-tb;
        text-align: left;
        box-shadow: var(--c2t-shadow);
        box-sizing: border-box;
        overflow: hidden;
        transition: background 0.2s ease, color 0.2s ease, border-color 0.2s ease;
      }

      #ctx2tool-panel *,
      #ctx2tool-panel *::before,
      #ctx2tool-panel *::after {
        box-sizing: border-box;
      }

      #ctx2tool-panel button,
      #ctx2tool-panel input,
      #ctx2tool-panel select {
        margin: 0;
        font-family: inherit;
        line-height: 1.3;
        box-shadow: none;
      }

      #ctx2tool-panel.logs-mode {
        max-width: 600px;
        height: 88vh;
        max-height: 88vh;
      }

      #ctx2tool-panel[data-theme="light"] {
        color-scheme: light;
        --c2t-bg: #ffffff;
        --c2t-surface: #f2f4f7;
        --c2t-text: #1e293b;
        --c2t-muted: #64748b;
        --c2t-border: rgba(15, 23, 42, 0.11);
        --c2t-accent: #2563eb;
        --c2t-accent-text: #ffffff;
        --c2t-switch-off: #cbd5e1;
        --c2t-shadow: 0 12px 36px rgba(15, 23, 42, 0.16);
        --c2t-err: #dc2626;
      }

      #ctx2tool-panel .c2t-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        margin-bottom: 10px;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-title {
        font-size: 14px;
        font-weight: 600;
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        white-space: nowrap;
      }

      #ctx2tool-panel .c2t-ver {
        font-size: 11px;
        color: var(--c2t-muted);
        background: var(--c2t-surface);
        padding: 2px 6px;
        border-radius: 999px;
        white-space: nowrap;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-header-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-icon-btn {
        width: 30px;
        height: 30px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 8px;
        border: 1px solid var(--c2t-border);
        background: var(--c2t-surface);
        color: var(--c2t-text);
        cursor: pointer;
        padding: 0;
        line-height: 0;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-icon-btn.active {
        border-color: var(--c2t-accent);
        color: var(--c2t-accent);
      }

      #ctx2tool-panel .c2t-icon-btn:active {
        transform: scale(0.94);
      }

      #ctx2tool-panel .c2t-tabs {
        display: flex;
        gap: 4px;
        background: var(--c2t-surface);
        padding: 3px;
        border-radius: 9px;
        margin-bottom: 10px;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-tab-btn {
        flex: 1 1 0;
        min-width: 0;
        padding: 6px 8px;
        font-size: 13px;
        font-weight: 500;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: var(--c2t-muted);
        cursor: pointer;
        white-space: nowrap;
        text-align: center;
      }

      #ctx2tool-panel .c2t-tab-btn.active {
        background: var(--c2t-bg);
        color: var(--c2t-text);
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
      }

      #ctx2tool-tab-settings,
      #ctx2tool-tab-retry {
        overflow-y: auto;
        overflow-x: hidden;
        min-height: 0;
      }

      #ctx2tool-panel .c2t-grid-2 {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        gap: 10px;
        margin-bottom: 10px;
      }

      #ctx2tool-panel .c2t-grid-2 > div {
        min-width: 0;
      }

      #ctx2tool-panel .c2t-inline-group {
        display: flex;
        gap: 8px;
        align-items: center;
      }

      #ctx2tool-panel .c2t-inline-group .c2t-input {
        flex: 1 1 0;
        min-width: 0;
      }

      #ctx2tool-panel .c2t-inline-group .c2t-select {
        width: 92px;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-chip-group {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }

      #ctx2tool-panel .c2t-chip {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: auto;
        padding: 5px 10px;
        border-radius: 999px;
        border: 1px solid var(--c2t-border);
        background: var(--c2t-surface);
        color: var(--c2t-muted);
        font-size: 12px;
        white-space: nowrap;
        flex-shrink: 0;
        cursor: pointer;
        user-select: none;
        transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
      }

      #ctx2tool-panel .c2t-chip.active {
        background: var(--c2t-accent);
        border-color: var(--c2t-accent);
        color: var(--c2t-accent-text);
      }

      #ctx2tool-panel .c2t-divider {
        height: 1px;
        background: var(--c2t-border);
        margin: 8px 0;
      }

      #ctx2tool-panel .c2t-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 7px 0;
        gap: 12px;
      }

      #ctx2tool-panel .c2t-row > span {
        flex: 1 1 auto;
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      #ctx2tool-panel .c2t-field {
        margin-bottom: 10px;
      }

      #ctx2tool-panel .c2t-label {
        display: block;
        margin-bottom: 4px;
        color: var(--c2t-muted);
        font-size: 12px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      #ctx2tool-panel .c2t-input,
      #ctx2tool-panel .c2t-select {
        width: 100%;
        height: 36px;
        padding: 0 10px;
        border-radius: 8px;
        background: var(--c2t-surface);
        color: var(--c2t-text);
        border: 1px solid var(--c2t-border);
        font-size: 13px;
        outline: none;
      }

      #ctx2tool-panel .c2t-select option {
        background: var(--c2t-bg);
        color: var(--c2t-text);
      }

      #ctx2tool-panel .c2t-input:focus,
      #ctx2tool-panel .c2t-select:focus {
        border-color: var(--c2t-accent);
      }

      #ctx2tool-panel .c2t-switch {
        position: relative;
        display: inline-block;
        width: 38px;
        height: 20px;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-switch input {
        opacity: 0;
        width: 0;
        height: 0;
      }

      #ctx2tool-panel .c2t-slider {
        position: absolute;
        inset: 0;
        cursor: pointer;
        background: var(--c2t-switch-off);
        border-radius: 999px;
        transition: background 0.2s ease;
      }

      #ctx2tool-panel .c2t-slider::before {
        content: "";
        position: absolute;
        width: 14px;
        height: 14px;
        left: 3px;
        top: 3px;
        background: #ffffff;
        border-radius: 50%;
        transition: transform 0.2s ease;
      }

      #ctx2tool-panel .c2t-switch input:checked + .c2t-slider {
        background: var(--c2t-accent);
      }

      #ctx2tool-panel .c2t-switch input:checked + .c2t-slider::before {
        transform: translateX(18px);
      }

      #ctx2tool-panel .c2t-actions {
        display: flex;
        gap: 8px;
        margin-top: 12px;
      }

      #ctx2tool-panel .c2t-btn-primary {
        flex: 1 1 0;
        min-width: 0;
        height: 36px;
        padding: 0 12px;
        border-radius: 8px;
        border: none;
        background: var(--c2t-accent);
        color: var(--c2t-accent-text);
        font-weight: 600;
        font-size: 13px;
        white-space: nowrap;
        cursor: pointer;
      }

      #ctx2tool-panel .c2t-btn-secondary {
        height: 36px;
        padding: 0 16px;
        border-radius: 8px;
        border: 1px solid var(--c2t-border);
        background: var(--c2t-surface);
        color: var(--c2t-text);
        font-size: 13px;
        white-space: nowrap;
        flex-shrink: 0;
        cursor: pointer;
      }

      #ctx2tool-tab-logs {
        display: none;
        flex: 1;
        min-height: 0;
        flex-direction: column;
        gap: 8px;
      }

      #ctx2tool-panel .c2t-log-bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-log-pills {
        display: flex;
        gap: 6px;
        align-items: center;
        flex-wrap: nowrap;
        overflow-x: auto;
        min-width: 0;
      }

      #ctx2tool-panel .c2t-pill {
        min-width: 28px;
        height: 28px;
        padding: 0 8px;
        border-radius: 7px;
        border: 1px solid var(--c2t-border);
        background: var(--c2t-surface);
        color: var(--c2t-muted);
        font-size: 12px;
        font-weight: 600;
        white-space: nowrap;
        flex-shrink: 0;
        cursor: pointer;
      }

      #ctx2tool-panel .c2t-pill.active {
        background: var(--c2t-accent);
        border-color: var(--c2t-accent);
        color: var(--c2t-accent-text);
      }

      #ctx2tool-panel .c2t-log-tools {
        display: flex;
        gap: 6px;
        align-items: center;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-meta-box {
        padding: 8px 10px;
        border-radius: 8px;
        background: var(--c2t-surface);
        border: 1px solid var(--c2t-border);
        color: var(--c2t-muted);
        font-size: 11px;
        line-height: 1.45;
        white-space: pre-wrap;
        word-break: break-all;
        max-height: 24vh;
        overflow-y: auto;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-reader {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 10px 12px;
        border-radius: 10px;
        background: var(--c2t-surface);
        border: 1px solid var(--c2t-border);
        color: var(--c2t-text);
        white-space: pre-wrap;
        word-break: break-word;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        line-height: 1.55;
      }

      #ctx2tool-panel .c2t-log-foot {
        font-size: 11px;
        color: var(--c2t-muted);
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-log-foot > span:first-child {
        flex: 1 1 auto;
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      #ctx2tool-panel .c2t-log-foot > span:last-child {
        white-space: nowrap;
        flex-shrink: 0;
      }

      #ctx2tool-panel .c2t-empty {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--c2t-muted);
        font-size: 13px;
      }

      #ctx2tool-qr-log-btn {
        display: inline-flex !important;
        align-items: center;
        justify-content: center;
        min-width: 28px;
        padding: 4px 7px;
        line-height: 0;
      }
    `;
    parentDoc.head.appendChild(style);
  }

  function applyTheme(theme) {
    const safeTheme = theme === 'light' ? 'light' : 'dark';
    CONFIG.theme = safeTheme;
    const panel = parentDoc.getElementById('ctx2tool-panel');
    const themeBtn = parentDoc.getElementById('ctx2tool-theme-toggle');
    if (panel) panel.setAttribute('data-theme', safeTheme);
    if (themeBtn) themeBtn.innerHTML = safeTheme === 'dark' ? ICON_SUN : ICON_MOON;
  }

  function updateWandLabel() {
    const label = parentDoc.getElementById('ctx2tool-wand-label');
    if (label) {
      if (CONFIG.enabled && parentWin.__STAPI_ACTIVE_PROFILE__?.toolCalling === false) {
        label.textContent = '上下文转工具 (此渠道已跳过)';
      } else {
        label.textContent = CONFIG.enabled ? '上下文转工具 (开)' : '上下文转工具 (关)';
      }
    }
  }

  function removeQrLogBtn() {
    if (qrTimer) {
      clearTimeout(qrTimer);
      qrTimer = null;
    }
    if (qrDebounceTimer) {
      clearTimeout(qrDebounceTimer);
      qrDebounceTimer = null;
    }
    if (qrObserver) {
      qrObserver.disconnect();
      qrObserver = null;
    }
    parentDoc.getElementById('ctx2tool-qr-log-btn')?.remove();
  }

  function ensureQrButtonInDom() {
    if (!CONFIG.showQrLogBtn) return false;
    const qrBar = parentDoc.getElementById('qr--bar');
    if (!qrBar) return false;

    const container = qrBar.querySelector('.qr--buttons') || qrBar;
    const existing = parentDoc.getElementById('ctx2tool-qr-log-btn');
    if (existing && container.contains(existing)) return true;
    if (existing) existing.remove();

    const btn = parentDoc.createElement('div');
    btn.id = 'ctx2tool-qr-log-btn';
    btn.className = 'qr--button menu_button interactable';
    btn.innerHTML = ICON_LOG;
    btn.onclick = (e) => {
      e.stopPropagation();
      openPanel('logs');
    };
    container.appendChild(btn);
    return true;
  }

  function mountQrLogBtn(retry = 0) {
    if (!CONFIG.showQrLogBtn) {
      removeQrLogBtn();
      return;
    }

    const ok = ensureQrButtonInDom();
    if (!ok && retry < 30) {
      if (qrTimer) clearTimeout(qrTimer);
      qrTimer = setTimeout(() => mountQrLogBtn(retry + 1), 350);
    }

    // 监听不会被切换聊天销毁的稳定父容器（#form_sheld / #send_form / body）
    if (!qrObserver) {
      const watchTarget =
        parentDoc.getElementById('form_sheld') ||
        parentDoc.getElementById('send_form') ||
        parentDoc.body;
      qrObserver = new MutationObserver(() => {
        if (!CONFIG.showQrLogBtn) return;
        if (qrDebounceTimer) clearTimeout(qrDebounceTimer);
        qrDebounceTimer = setTimeout(() => {
          ensureQrButtonInDom();
        }, 120);
      });
      qrObserver.observe(watchTarget, { childList: true, subtree: true });
    }
  }

  function syncQrLogBtn() {
    if (CONFIG.showQrLogBtn) {
      mountQrLogBtn(0);
    } else {
      removeQrLogBtn();
    }
  }

  function openPanel(tab) {
    const backdrop = parentDoc.getElementById('ctx2tool-backdrop');
    if (!backdrop) return;
    syncSettingsUI();
    switchTab(tab || activeTab);
    backdrop.style.display = 'flex';
  }

  function closePanel() {
    const backdrop = parentDoc.getElementById('ctx2tool-backdrop');
    if (backdrop) backdrop.style.display = 'none';
  }

  function renderLogView() {
    const pillsEl = parentDoc.getElementById('ctx2tool-log-pills');
    const metaEl = parentDoc.getElementById('ctx2tool-meta-box');
    const readerEl = parentDoc.getElementById('ctx2tool-reader');
    const footEl = parentDoc.getElementById('ctx2tool-log-foot');
    const infoBtn = parentDoc.getElementById('ctx2tool-info-btn');
    if (!pillsEl || !readerEl || !metaEl || !footEl) return;

    if (selectedLogIdx >= promptLogs.length) selectedLogIdx = 0;

    pillsEl.innerHTML = promptLogs
      .map(
        (_, i) =>
          `<button type="button" class="c2t-pill ${i === selectedLogIdx ? 'active' : ''}" data-log-idx="${i}">${i + 1}</button>`,
      )
      .join('');

    pillsEl.querySelectorAll('.c2t-pill').forEach((btn) => {
      btn.onclick = () => {
        selectedLogIdx = Number(btn.getAttribute('data-log-idx'));
        renderLogView();
      };
    });

    if (infoBtn) infoBtn.classList.toggle('active', showMetaBox);

    if (promptLogs.length === 0) {
      metaEl.style.display = 'none';
      readerEl.className = 'c2t-empty';
      readerEl.textContent = CONFIG.enableLog ? '暂无记录' : '日志已关闭';
      footEl.innerHTML = '';
      return;
    }

    const cur = promptLogs[selectedLogIdx];
    metaEl.style.display = showMetaBox && cur.meta ? 'block' : 'none';
    if (cur.meta) metaEl.textContent = cur.meta;

    readerEl.className = 'c2t-reader';
    readerEl.textContent = cur.fullPrompt || cur.summary;
    if (cur.level === 'ERR') {
      readerEl.style.color = 'var(--c2t-err)';
    } else if (cur.level === 'RETRY') {
      readerEl.style.color = 'var(--c2t-accent)';
    } else {
      readerEl.style.color = '';
    }

    footEl.innerHTML = `<span>${escapeHtml(cur.time)} · ${escapeHtml(cur.summary)}</span><span>${selectedLogIdx + 1}/${promptLogs.length}</span>`;
  }

  function syncSettingsUI() {
    const enabledEl = parentDoc.getElementById('ctx2tool-cfg-enabled');
    const modeEl = parentDoc.getElementById('ctx2tool-cfg-mode');
    const placeholderWrap = parentDoc.getElementById('ctx2tool-placeholder-wrap');
    const placeholderRoleEl = parentDoc.getElementById('ctx2tool-cfg-placeholder-role');
    const placeholderEl = parentDoc.getElementById('ctx2tool-cfg-placeholder');
    const toolNameEl = parentDoc.getElementById('ctx2tool-cfg-toolname');
    const disableCallEl = parentDoc.getElementById('ctx2tool-cfg-disablecall');
    const onlyMainEl = parentDoc.getElementById('ctx2tool-cfg-onlymain');
    const apiFilterEl = parentDoc.getElementById('ctx2tool-cfg-apifilter');
    const enableLogEl = parentDoc.getElementById('ctx2tool-cfg-enablelog');
    const showQrEl = parentDoc.getElementById('ctx2tool-cfg-showqr');
    const showToastEl = parentDoc.getElementById('ctx2tool-cfg-showtoast');

    if (!enabledEl) return;
    enabledEl.checked = !!CONFIG.enabled;
    modeEl.value = CONFIG.mode;
    placeholderRoleEl.value = CONFIG.placeholderRole || 'user';
    placeholderEl.value = CONFIG.placeholderText;
    placeholderWrap.style.display = CONFIG.mode === 'all_with_placeholder' ? 'block' : 'none';
    toolNameEl.value = CONFIG.toolName;
    disableCallEl.checked = !!CONFIG.disableToolCall;
    onlyMainEl.checked = CONFIG.onlyMainChat !== false;
    apiFilterEl.value = CONFIG.apiFilter || '';
    enableLogEl.checked = !!CONFIG.enableLog;
    showQrEl.checked = !!CONFIG.showQrLogBtn;
    showToastEl.checked = !!CONFIG.showToast;

    // 同步自动重入模块 UI
    const retryEnabledEl = parentDoc.getElementById('ctx2tool-retry-enabled');
    if (retryEnabledEl) {
      retryEnabledEl.checked = !!CONFIG.retryEnabled;
      parentDoc.getElementById('ctx2tool-retry-max').value = CONFIG.retryMaxCount;
      parentDoc.getElementById('ctx2tool-retry-delay').value = CONFIG.retryDelaySec;
      parentDoc.getElementById('ctx2tool-retry-keywords').value = CONFIG.retryCustomKeywords || '';
      const shortOnEl = parentDoc.getElementById('ctx2tool-retry-short');
      shortOnEl.checked = !!CONFIG.retryOnShort;
      parentDoc.getElementById('ctx2tool-short-wrap').style.display = CONFIG.retryOnShort ? 'block' : 'none';
      parentDoc.getElementById('ctx2tool-retry-short-val').value = CONFIG.retryShortThreshold;
      parentDoc.getElementById('ctx2tool-retry-short-unit').value = CONFIG.retryShortUnit || 'token';
      const ignoreThinkEl = parentDoc.getElementById('ctx2tool-retry-ignore-think');
      ignoreThinkEl.checked = CONFIG.retryIgnoreThink !== false;
      parentDoc.getElementById('ctx2tool-think-wrap').style.display =
        CONFIG.retryIgnoreThink !== false ? 'block' : 'none';
      parentDoc.getElementById('ctx2tool-retry-think-tags').value =
        CONFIG.retryThinkTags ?? DEFAULT_RETRY_CONFIG.retryThinkTags;

      parentDoc.querySelectorAll('#ctx2tool-retry-chips .c2t-chip').forEach((chip) => {
        const key = chip.getAttribute('data-retry-key');
        chip.classList.toggle('active', !!CONFIG[key]);
      });
    }

    applyTheme(CONFIG.theme);
    updateWandLabel();
  }

  function switchTab(tab) {
    activeTab = tab;
    const panel = parentDoc.getElementById('ctx2tool-panel');
    const settingsBody = parentDoc.getElementById('ctx2tool-tab-settings');
    const retryBody = parentDoc.getElementById('ctx2tool-tab-retry');
    const logsBody = parentDoc.getElementById('ctx2tool-tab-logs');
    const btnSettings = parentDoc.getElementById('ctx2tool-tabbtn-settings');
    const btnRetry = parentDoc.getElementById('ctx2tool-tabbtn-retry');
    const btnLogs = parentDoc.getElementById('ctx2tool-tabbtn-logs');
    if (!settingsBody || !retryBody || !logsBody || !panel) return;

    const isSettings = tab === 'settings';
    const isRetry = tab === 'retry';
    const isLogs = tab === 'logs';

    panel.classList.toggle('logs-mode', isLogs);
    settingsBody.style.display = isSettings ? 'block' : 'none';
    retryBody.style.display = isRetry ? 'block' : 'none';
    logsBody.style.display = isLogs ? 'flex' : 'none';
    btnSettings.classList.toggle('active', isSettings);
    btnRetry.classList.toggle('active', isRetry);
    btnLogs.classList.toggle('active', isLogs);

    if (isLogs) renderLogView();
  }

  function injectWandMenuItem(retry = 0) {
    parentDoc.getElementById('ctx2tool-wand-item')?.remove();

    const menu = parentDoc.getElementById('extensionsMenu');
    if (!menu) {
      if (retry < 30) {
        wandTimer = setTimeout(() => injectWandMenuItem(retry + 1), 300);
      }
      return;
    }

    const item = parentDoc.createElement('div');
    item.id = 'ctx2tool-wand-item';
    item.className = 'list-group-item flex-container flexGap5';
    item.style.cursor = 'pointer';
    item.innerHTML = `
      <div class="fa-solid fa-wrench extensionsMenuExtensionButton"></div>
      <span id="ctx2tool-wand-label"></span>
    `;

    item.onclick = (e) => {
      e.stopPropagation();
      menu.style.display = 'none';
      openPanel('settings');
    };

    menu.appendChild(item);
    updateWandLabel();
  }

  function initUI() {
    parentDoc.getElementById('ctx2tool-float-btn')?.remove();
    parentDoc.getElementById('ctx2tool-log-btn')?.remove();
    parentDoc.getElementById('ctx2tool-log-panel')?.remove();
    parentDoc.getElementById('ctx2tool-backdrop')?.remove();
    parentDoc.getElementById('ctx2tool-panel')?.remove();

    injectStyles();

    const backdrop = parentDoc.createElement('div');
    backdrop.id = 'ctx2tool-backdrop';
    backdrop.onclick = (e) => {
      if (e.target === backdrop) closePanel();
    };

    const panel = parentDoc.createElement('div');
    panel.id = 'ctx2tool-panel';
    panel.setAttribute('data-theme', CONFIG.theme === 'light' ? 'light' : 'dark');

    panel.innerHTML = `
      <div class="c2t-header">
        <div class="c2t-title">
          <span>ContextToTool</span>
          <span class="c2t-ver">v${VERSION}</span>
        </div>
        <div class="c2t-header-actions">
          <button id="ctx2tool-theme-toggle" class="c2t-icon-btn" type="button"></button>
          <button id="ctx2tool-close" class="c2t-icon-btn" type="button">${ICON_CLOSE}</button>
        </div>
      </div>

      <div class="c2t-tabs">
        <button id="ctx2tool-tabbtn-settings" class="c2t-tab-btn" type="button">打包</button>
        <button id="ctx2tool-tabbtn-retry" class="c2t-tab-btn" type="button">重入</button>
        <button id="ctx2tool-tabbtn-logs" class="c2t-tab-btn" type="button">日志</button>
      </div>

      <div id="ctx2tool-tab-settings">
        <div class="c2t-row">
          <span>启用</span>
          <label class="c2t-switch">
            <input id="ctx2tool-cfg-enabled" type="checkbox" />
            <span class="c2t-slider"></span>
          </label>
        </div>

        <div class="c2t-field" style="margin-top:6px;">
          <label class="c2t-label" for="ctx2tool-cfg-mode">打包模式</label>
          <select id="ctx2tool-cfg-mode" class="c2t-select">
            <option value="all_with_placeholder">全部打包 + 自定义留底</option>
            <option value="all">保留原最后一条</option>
            <option value="all_copy_last">全部打包 + 原最后一条留底</option>
            <option value="system_only">仅打包 system</option>
          </select>
        </div>

        <div id="ctx2tool-placeholder-wrap">
          <div class="c2t-field">
            <label class="c2t-label" for="ctx2tool-cfg-placeholder-role">留底身份</label>
            <select id="ctx2tool-cfg-placeholder-role" class="c2t-select">
              <option value="user">user</option>
              <option value="system">system</option>
              <option value="assistant">assistant</option>
            </select>
          </div>

          <div class="c2t-field">
            <label class="c2t-label" for="ctx2tool-cfg-placeholder">留底内容</label>
            <input id="ctx2tool-cfg-placeholder" class="c2t-input" type="text" placeholder="留空即空消息" />
          </div>
        </div>

        <div class="c2t-field">
          <label class="c2t-label" for="ctx2tool-cfg-toolname">工具名称</label>
          <input id="ctx2tool-cfg-toolname" class="c2t-input" type="text" />
        </div>

        <div class="c2t-row">
          <span>仅主对话生效</span>
          <label class="c2t-switch">
            <input id="ctx2tool-cfg-onlymain" type="checkbox" />
            <span class="c2t-slider"></span>
          </label>
        </div>

        <div class="c2t-field">
          <label class="c2t-label" for="ctx2tool-cfg-apifilter">主 API 白名单</label>
          <input id="ctx2tool-cfg-apifilter" class="c2t-input" type="text" placeholder="模型名或URL，逗号分隔" />
        </div>

        <div class="c2t-row">
          <span>tool_choice: none</span>
          <label class="c2t-switch">
            <input id="ctx2tool-cfg-disablecall" type="checkbox" />
            <span class="c2t-slider"></span>
          </label>
        </div>

        <div class="c2t-row">
          <span>记录日志</span>
          <label class="c2t-switch">
            <input id="ctx2tool-cfg-enablelog" type="checkbox" />
            <span class="c2t-slider"></span>
          </label>
        </div>

        <div class="c2t-row">
          <span>QR 栏快捷日志</span>
          <label class="c2t-switch">
            <input id="ctx2tool-cfg-showqr" type="checkbox" />
            <span class="c2t-slider"></span>
          </label>
        </div>

        <div class="c2t-row">
          <span>顶部弹窗</span>
          <label class="c2t-switch">
            <input id="ctx2tool-cfg-showtoast" type="checkbox" />
            <span class="c2t-slider"></span>
          </label>
        </div>

        <div class="c2t-actions">
          <button id="ctx2tool-save" class="c2t-btn-primary" type="button">保存</button>
          <button id="ctx2tool-reset" class="c2t-btn-secondary" type="button">重置</button>
        </div>
      </div>

      <div id="ctx2tool-tab-retry" style="display:none;">
        <div class="c2t-row">
          <span>启用自动重入</span>
          <label class="c2t-switch">
            <input id="ctx2tool-retry-enabled" type="checkbox" />
            <span class="c2t-slider"></span>
          </label>
        </div>

        <div class="c2t-grid-2" style="margin-top:6px;">
          <div>
            <label class="c2t-label" for="ctx2tool-retry-max">最大重试次数</label>
            <input id="ctx2tool-retry-max" class="c2t-input" type="number" min="1" max="20" step="1" />
          </div>
          <div>
            <label class="c2t-label" for="ctx2tool-retry-delay">重试延迟 (秒)</label>
            <input id="ctx2tool-retry-delay" class="c2t-input" type="number" min="1" max="60" step="1" />
          </div>
        </div>

        <div class="c2t-field">
          <label class="c2t-label">报错触发条件</label>
          <div id="ctx2tool-retry-chips" class="c2t-chip-group">
            <button type="button" class="c2t-chip" data-retry-key="retryOn429">429 限流</button>
            <button type="button" class="c2t-chip" data-retry-key="retryOn499">499 中断</button>
            <button type="button" class="c2t-chip" data-retry-key="retryOn500">500</button>
            <button type="button" class="c2t-chip" data-retry-key="retryOn5xx">502/503/504</button>
            <button type="button" class="c2t-chip" data-retry-key="retryOnNetwork">超时/断网</button>
            <button type="button" class="c2t-chip" data-retry-key="retryOnEmpty">空回复</button>
          </div>
        </div>

        <div class="c2t-field">
          <label class="c2t-label" for="ctx2tool-retry-keywords">自定义报错关键词</label>
          <input id="ctx2tool-retry-keywords" class="c2t-input" type="text" placeholder="关键词，逗号分隔" />
        </div>

        <div class="c2t-divider"></div>

        <div class="c2t-row">
          <span>回复过短时自动重入</span>
          <label class="c2t-switch">
            <input id="ctx2tool-retry-short" type="checkbox" />
            <span class="c2t-slider"></span>
          </label>
        </div>

        <div id="ctx2tool-short-wrap" style="display:none;">
          <div class="c2t-field" style="margin-top:4px;">
            <label class="c2t-label" for="ctx2tool-retry-short-val">最少输出阈值</label>
            <div class="c2t-inline-group">
              <input id="ctx2tool-retry-short-val" class="c2t-input" type="number" min="1" max="100000" step="10" />
              <select id="ctx2tool-retry-short-unit" class="c2t-select">
                <option value="token">Token</option>
                <option value="char">字符</option>
              </select>
            </div>
          </div>

          <div class="c2t-row">
            <span>忽略思考标签</span>
            <label class="c2t-switch">
              <input id="ctx2tool-retry-ignore-think" type="checkbox" />
              <span class="c2t-slider"></span>
            </label>
          </div>

          <div id="ctx2tool-think-wrap" class="c2t-field" style="margin-top:4px;">
            <label class="c2t-label" for="ctx2tool-retry-think-tags">思考标签</label>
            <input id="ctx2tool-retry-think-tags" class="c2t-input" type="text" placeholder="think,thinking,thought" />
          </div>
        </div>

        <div class="c2t-actions">
          <button id="ctx2tool-retry-save" class="c2t-btn-primary" type="button">保存</button>
          <button id="ctx2tool-retry-reset" class="c2t-btn-secondary" type="button">重置</button>
        </div>
      </div>

      <div id="ctx2tool-tab-logs">
        <div class="c2t-log-bar">
          <div id="ctx2tool-log-pills" class="c2t-log-pills"></div>
          <div class="c2t-log-tools">
            <button id="ctx2tool-info-btn" class="c2t-icon-btn" type="button">${ICON_INFO}</button>
            <button id="ctx2tool-copy-btn" class="c2t-icon-btn" type="button">${ICON_COPY}</button>
            <button id="ctx2tool-clear-logs" class="c2t-icon-btn" type="button">${ICON_TRASH}</button>
          </div>
        </div>
        <div id="ctx2tool-meta-box" class="c2t-meta-box" style="display:none;"></div>
        <div id="ctx2tool-reader" class="c2t-empty"></div>
        <div id="ctx2tool-log-foot" class="c2t-log-foot"></div>
      </div>
    `;

    backdrop.appendChild(panel);
    parentDoc.body.appendChild(backdrop);

    parentDoc.getElementById('ctx2tool-close').onclick = closePanel;
    parentDoc.getElementById('ctx2tool-theme-toggle').onclick = () => {
      applyTheme(CONFIG.theme === 'dark' ? 'light' : 'dark');
      saveConfig(CONFIG);
    };

    parentDoc.getElementById('ctx2tool-tabbtn-settings').onclick = () => switchTab('settings');
    parentDoc.getElementById('ctx2tool-tabbtn-retry').onclick = () => switchTab('retry');
    parentDoc.getElementById('ctx2tool-tabbtn-logs').onclick = () => switchTab('logs');

    parentDoc.getElementById('ctx2tool-info-btn').onclick = () => {
      showMetaBox = !showMetaBox;
      renderLogView();
    };

    parentDoc.getElementById('ctx2tool-copy-btn').onclick = async () => {
      const cur = promptLogs[selectedLogIdx];
      const text = cur?.fullPrompt || cur?.summary;
      if (!text) return;
      try {
        await (parentWin.navigator?.clipboard || navigator.clipboard).writeText(text);
        if (typeof toastr !== 'undefined') toastr.success('已复制', `ContextToTool v${VERSION}`);
      } catch (_) {
        const ta = parentDoc.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        parentDoc.body.appendChild(ta);
        ta.select();
        parentDoc.execCommand('copy');
        ta.remove();
        if (typeof toastr !== 'undefined') toastr.success('已复制', `ContextToTool v${VERSION}`);
      }
    };

    parentDoc.getElementById('ctx2tool-clear-logs').onclick = () => {
      promptLogs.length = 0;
      selectedLogIdx = 0;
      renderLogView();
    };

    parentDoc.getElementById('ctx2tool-cfg-mode').onchange = (e) => {
      const wrap = parentDoc.getElementById('ctx2tool-placeholder-wrap');
      if (wrap) wrap.style.display = e.target.value === 'all_with_placeholder' ? 'block' : 'none';
    };

    // QR 栏开关实时生效并保存
    parentDoc.getElementById('ctx2tool-cfg-showqr').onchange = (e) => {
      CONFIG.showQrLogBtn = e.target.checked;
      saveConfig(CONFIG);
      syncQrLogBtn();
    };

    parentDoc.getElementById('ctx2tool-save').onclick = () => {
      const rawName = (parentDoc.getElementById('ctx2tool-cfg-toolname').value || '').trim();
      const safeToolName = rawName.replace(/[^a-zA-Z0-9_-]/g, '') || DEFAULT_CONFIG.toolName;
      const rawPlaceholder = parentDoc.getElementById('ctx2tool-cfg-placeholder').value;

      CONFIG = Object.assign({}, CONFIG, {
        enabled: parentDoc.getElementById('ctx2tool-cfg-enabled').checked,
        mode: parentDoc.getElementById('ctx2tool-cfg-mode').value,
        placeholderRole: parentDoc.getElementById('ctx2tool-cfg-placeholder-role').value || 'user',
        placeholderText: rawPlaceholder,
        toolName: safeToolName,
        disableToolCall: parentDoc.getElementById('ctx2tool-cfg-disablecall').checked,
        onlyMainChat: parentDoc.getElementById('ctx2tool-cfg-onlymain').checked,
        apiFilter: (parentDoc.getElementById('ctx2tool-cfg-apifilter').value || '').trim(),
        enableLog: parentDoc.getElementById('ctx2tool-cfg-enablelog').checked,
        showQrLogBtn: parentDoc.getElementById('ctx2tool-cfg-showqr').checked,
        showToast: parentDoc.getElementById('ctx2tool-cfg-showtoast').checked,
      });

      saveConfig(CONFIG);
      syncSettingsUI();
      syncQrLogBtn();
      if (typeof toastr !== 'undefined') {
        toastr.success('已保存', `ContextToTool v${VERSION}`);
      }
    };

    parentDoc.getElementById('ctx2tool-reset').onclick = () => {
      CONFIG = Object.assign({}, CONFIG, DEFAULT_PACK_CONFIG);
      saveConfig(CONFIG);
      syncSettingsUI();
      syncQrLogBtn();
      if (typeof toastr !== 'undefined') {
        toastr.info('打包配置已重置', `ContextToTool v${VERSION}`);
      }
    };

    // 自动重入 Tab 交互绑定（统一由底部“保存”按钮提交生效）
    parentDoc.querySelectorAll('#ctx2tool-retry-chips .c2t-chip').forEach((chip) => {
      chip.onclick = () => {
        chip.classList.toggle('active');
      };
    });

    parentDoc.getElementById('ctx2tool-retry-short').onchange = (e) => {
      const wrap = parentDoc.getElementById('ctx2tool-short-wrap');
      if (wrap) wrap.style.display = e.target.checked ? 'block' : 'none';
    };

    parentDoc.getElementById('ctx2tool-retry-ignore-think').onchange = (e) => {
      const wrap = parentDoc.getElementById('ctx2tool-think-wrap');
      if (wrap) wrap.style.display = e.target.checked ? 'block' : 'none';
    };

    parentDoc.getElementById('ctx2tool-retry-save').onclick = () => {
      const maxCount = Math.min(20, Math.max(1, parseInt(parentDoc.getElementById('ctx2tool-retry-max').value, 10) || 3));
      const delaySec = Math.min(60, Math.max(1, parseInt(parentDoc.getElementById('ctx2tool-retry-delay').value, 10) || 3));
      const shortVal = Math.max(1, parseInt(parentDoc.getElementById('ctx2tool-retry-short-val').value, 10) || 100);

      const chipFlags = {};
      parentDoc.querySelectorAll('#ctx2tool-retry-chips .c2t-chip').forEach((chip) => {
        const key = chip.getAttribute('data-retry-key');
        if (key) chipFlags[key] = chip.classList.contains('active');
      });

      CONFIG = Object.assign(
        {},
        CONFIG,
        {
          retryEnabled: parentDoc.getElementById('ctx2tool-retry-enabled').checked,
          retryMaxCount: maxCount,
          retryDelaySec: delaySec,
          retryCustomKeywords: (parentDoc.getElementById('ctx2tool-retry-keywords').value || '').trim(),
          retryOnShort: parentDoc.getElementById('ctx2tool-retry-short').checked,
          retryShortThreshold: shortVal,
          retryShortUnit: parentDoc.getElementById('ctx2tool-retry-short-unit').value || 'token',
          retryIgnoreThink: parentDoc.getElementById('ctx2tool-retry-ignore-think').checked,
          retryThinkTags: (parentDoc.getElementById('ctx2tool-retry-think-tags').value || '').trim(),
        },
        chipFlags,
      );

      if (!CONFIG.retryEnabled) cancelPendingRetry(true);
      saveConfig(CONFIG);
      syncSettingsUI();
      if (typeof toastr !== 'undefined') {
        toastr.success('自动重入配置已保存', `ContextToTool v${VERSION}`);
      }
    };

    parentDoc.getElementById('ctx2tool-retry-reset').onclick = () => {
      cancelPendingRetry(true);
      CONFIG = Object.assign({}, CONFIG, DEFAULT_RETRY_CONFIG);
      saveConfig(CONFIG);
      syncSettingsUI();
      if (typeof toastr !== 'undefined') {
        toastr.info('自动重入配置已重置', `ContextToTool v${VERSION}`);
      }
    };

    injectWandMenuItem();
    syncSettingsUI();
    syncQrLogBtn();
    switchTab('settings');
  }

  // ==================== 自动重入模块 ====================
  const retryState = {
    inGen: false,
    isQuiet: false,
    userAborted: false,
    isAutoRetrying: false,
    autoRetryArmedAt: 0,
    count: 0,
    timer: null,
    fallbackTimer: null,
    genId: 0,
    settledGenId: -1,
    lastGenEndedAt: 0,
    capturedErrors: [],
    messageReceived: false,
    preGenChatLen: 0,
    preGenLastMes: '',
    preGenSwipeId: -1,
    shortCheckResult: null,
    shortCheckPromise: null,
  };

  const CTX2TOOL_STATE_KEY = '__ST_CTX2TOOL_STATE__';

  function syncBridgeState(lastSettled = null, extra = null) {
    try {
      const prev = parentWin[CTX2TOOL_STATE_KEY] || {};
      const maxCount = Math.max(1, Number(CONFIG.retryMaxCount) || 3);
      const willRetry = Boolean(extra && extra.willRetry !== undefined ? extra.willRetry : retryState.timer);
      const retryCount = Number(retryState.count) || 0;
      const retryDisplayCount = willRetry ? Math.min(maxCount, retryCount + 1) : retryCount;
      parentWin[CTX2TOOL_STATE_KEY] = {
        retryEnabled: !!CONFIG.retryEnabled,
        inGen: !!retryState.inGen,
        isQuiet: !!retryState.isQuiet,
        genId: retryState.genId,
        settledGenId: retryState.settledGenId,
        isAutoRetrying: !!retryState.isAutoRetrying || !!retryState.timer,
        userAborted: !!retryState.userAborted,
        retryCount,
        retryDisplayCount,
        retryMaxCount: maxCount,
        willRetry,
        lastSuccessGenId: lastSettled
          ? lastSettled.success
            ? lastSettled.genId
            : -1
          : (prev.lastSuccessGenId ?? -1),
        lastResultSuccess: lastSettled
          ? !!lastSettled.success
          : (prev.lastResultSuccess ?? true),
        updatedAt: Date.now(),
      };
    } catch (_) {}
  }

  function emitRetryState(extra = null) {
    syncBridgeState(null, extra);
    try {
      const Ev = parentWin.CustomEvent || CustomEvent;
      parentWin.dispatchEvent(
        new Ev('st-ctx2tool:retry-state', {
          detail: parentWin[CTX2TOOL_STATE_KEY] || {},
        }),
      );
    } catch (_) {}
  }

  function emitGenSettled(genId, success, willRetry = false, reason = '') {
    syncBridgeState({ genId, success }, { willRetry });
    try {
      const Ev = parentWin.CustomEvent || CustomEvent;
      parentWin.dispatchEvent(
        new Ev('st-ctx2tool:gen-settled', {
          detail: {
            genId,
            success: !!success,
            willRetry: !!willRetry,
            reason: String(reason || ''),
          },
        }),
      );
    } catch (_) {}
  }

  syncBridgeState();

  function getStToastr() {
    return parentWin.toastr || (typeof toastr !== 'undefined' ? toastr : null);
  }

  function getStContext() {
    try {
      return parentWin.SillyTavern?.getContext?.() || null;
    } catch (_) {
      return null;
    }
  }

  function getStChat() {
    const ctx = getStContext();
    return Array.isArray(ctx?.chat) ? ctx.chat : [];
  }

  function isStGenerating() {
    const ctx = getStContext();
    if (ctx && typeof ctx.streamingProcessor !== 'undefined' && ctx.streamingProcessor) {
      return true;
    }
    const stopBtn = parentDoc.getElementById('mes_stop');
    if (stopBtn) {
      if (stopBtn.classList?.contains?.('displayNone')) return false;
      const style = parentWin.getComputedStyle(stopBtn);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
      if (typeof stopBtn.offsetWidth === 'number' && stopBtn.offsetWidth === 0 && stopBtn.offsetHeight === 0) {
        return false;
      }
      return true;
    }
    return false;
  }

  function cancelPendingRetry(resetCount = false) {
    if (retryState.timer) {
      clearTimeout(retryState.timer);
      retryState.timer = null;
    }
    if (retryState.fallbackTimer) {
      clearTimeout(retryState.fallbackTimer);
      retryState.fallbackTimer = null;
    }
    if (resetCount) {
      retryState.count = 0;
      retryState.isAutoRetrying = false;
      retryState.autoRetryArmedAt = 0;
      emitRetryState({ willRetry: false });
    }
  }

  function extractStatusCode(text) {
    const m = String(text || '').match(/(?<!\d)(429|499|500|502|503|504)(?!\d)/);
    return m ? Number(m[1]) : 0;
  }

  function scheduleFallbackEvaluate(curGenId, delayMs = 1200) {
    if (retryState.fallbackTimer) clearTimeout(retryState.fallbackTimer);
    retryState.fallbackTimer = setTimeout(() => {
      retryState.fallbackTimer = null;
      if (curGenId !== retryState.genId) return;
      if (retryState.settledGenId === curGenId) return;
      if (!isStGenerating()) {
        evaluateRetry(curGenId);
      } else {
        // 如果酒馆 UI 还没完全释放生成锁，再等 1 秒复检一次
        retryState.fallbackTimer = setTimeout(() => {
          retryState.fallbackTimer = null;
          if (curGenId === retryState.genId && retryState.settledGenId !== curGenId && !isStGenerating()) {
            evaluateRetry(curGenId);
          }
        }, 1000);
      }
    }, delayMs);
  }

  function recordRetryError(status, text, source) {
    if (!CONFIG.retryEnabled || retryState.isQuiet) return;
    const withinWindow = retryState.inGen || Date.now() - retryState.lastGenEndedAt < 3000;
    if (!withinWindow) return;
    const str = String(text || '').trim();
    const code = Number(status) || extractStatusCode(str);
    // 避免同一报错重复塞入多条完全相同的记录
    if (retryState.capturedErrors.some((e) => e.status === code && e.text === str && e.source === source)) {
      return;
    }
    retryState.capturedErrors.push({ status: code, text: str, source });
    // 若在 GENERATION_ENDED 之后才迟到弹出错误，允许重新结算一次
    if (retryState.settledGenId === retryState.genId && !retryState.timer && !retryState.userAborted) {
      retryState.settledGenId = -1;
    }
    scheduleFallbackEvaluate(retryState.genId, 900);
  }

  function stripThinkTags(text, tagListStr) {
    let out = String(text || '');
    const tags = String(tagListStr || '')
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const tag of tags) {
      const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pairedRe = new RegExp(`<${escaped}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${escaped}>`, 'gi');
      out = out.replace(pairedRe, '');
      const unclosedRe = new RegExp(`<${escaped}(?:\\s[^>]*)?>[\\s\\S]*$`, 'i');
      out = out.replace(unclosedRe, '');
    }
    return out.trim();
  }

  async function countTextLength(text, unit) {
    if (unit === 'char') return text.length;
    try {
      const ctx = getStContext();
      if (typeof ctx?.getTokenCountAsync === 'function') {
        const n = await ctx.getTokenCountAsync(text);
        if (typeof n === 'number' && !Number.isNaN(n)) return n;
      }
      if (typeof parentWin.getTokenCountAsync === 'function') {
        const n = await parentWin.getTokenCountAsync(text);
        if (typeof n === 'number' && !Number.isNaN(n)) return n;
      }
    } catch (_) {}
    // 兜底估算：CJK 字符约 1 token/字，其他字符约 4 字符/token
    const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
    const nonCjk = text.length - cjk;
    return Math.ceil(cjk + nonCjk / 4);
  }

  function matchErrorReason(errors) {
    if (!Array.isArray(errors) || errors.length === 0) return null;

    const customKeywords = String(CONFIG.retryCustomKeywords || '')
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const err of errors) {
      const code = Number(err.status) || 0;
      const raw = String(err.text || '');
      const lower = raw.toLowerCase();

      if (CONFIG.retryOn429) {
        if (
          code === 429 ||
          /\b429\b/.test(lower) ||
          lower.includes('too many requests') ||
          lower.includes('rate limit') ||
          lower.includes('rate_limit') ||
          lower.includes('quota exceeded') ||
          lower.includes('resource_exhausted')
        ) {
          return 'HTTP 429 限流';
        }
      }

      if (CONFIG.retryOn499) {
        if (
          code === 499 ||
          /\b499\b/.test(lower) ||
          lower.includes('context canceled') ||
          lower.includes('client closed request')
        ) {
          return 'HTTP 499 中断';
        }
      }

      if (CONFIG.retryOn500) {
        if (code === 500 || /\b500\b/.test(lower) || lower.includes('internal server error')) {
          return 'HTTP 500 错误';
        }
      }

      if (CONFIG.retryOn5xx) {
        if (
          code === 502 ||
          code === 503 ||
          code === 504 ||
          /\b(502|503|504)\b/.test(lower) ||
          lower.includes('bad gateway') ||
          lower.includes('service unavailable') ||
          lower.includes('gateway timeout') ||
          lower.includes('overloaded')
        ) {
          return `HTTP ${code || '5xx'} 网关/服务异常`;
        }
      }

      if (CONFIG.retryOnNetwork) {
        if (
          err.source === 'network' ||
          lower.includes('failed to fetch') ||
          lower.includes('networkerror') ||
          lower.includes('network error') ||
          lower.includes('econnreset') ||
          lower.includes('etimedout') ||
          lower.includes('timed out') ||
          lower.includes('timeout') ||
          lower.includes('socket hang up') ||
          lower.includes('load failed')
        ) {
          return '网络超时/断连';
        }
      }

      if (CONFIG.retryOnEmpty) {
        if (
          lower.includes('empty response') ||
          lower.includes('returned empty') ||
          lower.includes('no candidates') ||
          lower.includes('prohibited_content') ||
          lower.includes('content_filter') ||
          raw.includes('空回复')
        ) {
          return '空回复/拦截';
        }
      }

      for (const kw of customKeywords) {
        if (lower.includes(kw.toLowerCase())) {
          return `命中关键词: ${kw}`;
        }
      }
    }

    return null;
  }

  async function executeRetryAction() {
    const chat = getStChat();
    const lastMsg = chat.length > 0 ? chat[chat.length - 1] : null;
    const needFreshGenerate = !lastMsg || !!lastMsg.is_user;

    if (needFreshGenerate) {
      // AI 尚未落楼层（最后一条是用户消息），直接触发生成，不误删上一轮 AI 回复
      if (typeof triggerSlash === 'function') {
        await triggerSlash('/trigger');
        return;
      }
      const ctx = getStContext();
      if (typeof ctx?.generate === 'function') {
        await ctx.generate('normal');
        return;
      }
      parentDoc.getElementById('option_continue')?.click();
    } else {
      // 已有 AI 回复（过短/空回复/原本就在重生成），触发重生成
      if (typeof triggerSlash === 'function') {
        await triggerSlash('/regenerate');
        return;
      }
      const ctx = getStContext();
      if (typeof ctx?.regenerate === 'function') {
        await ctx.regenerate();
        return;
      }
      parentDoc.getElementById('option_regenerate')?.click();
    }
  }

  async function evaluateRetry(targetGenId) {
    if (targetGenId !== retryState.genId) return;
    if (retryState.settledGenId === targetGenId) return;
    retryState.settledGenId = targetGenId;
    retryState.inGen = false;

    if (!CONFIG.retryEnabled || retryState.isQuiet || retryState.userAborted) {
      if (retryState.userAborted) {
        emitGenSettled(targetGenId, false, false, '用户已中止');
      } else {
        syncBridgeState();
      }
      return;
    }

    if (retryState.shortCheckPromise) {
      try {
        await Promise.race([
          retryState.shortCheckPromise,
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      } catch (_) {}
    }

    if (targetGenId !== retryState.genId || retryState.userAborted) return;

    const errReason = matchErrorReason(retryState.capturedErrors);
    let shortReason = retryState.shortCheckResult?.trigger ? retryState.shortCheckResult.reason : null;

    // 兜底空回复检测：本轮未触发 MESSAGE_RECEIVED 且无报错，但聊天内容完全无新增/变化
    if (!errReason && !shortReason && CONFIG.retryOnEmpty && !retryState.messageReceived) {
      const chat = getStChat();
      const lastMsg = chat.length > 0 ? chat[chat.length - 1] : null;
      const unchanged =
        chat.length === retryState.preGenChatLen &&
        String(lastMsg?.mes || '') === retryState.preGenLastMes &&
        (lastMsg?.swipe_id ?? -1) === retryState.preGenSwipeId;
      if (unchanged && ['normal', 'regenerate', 'swipe'].includes(lastGenType)) {
        shortReason = '空回复（无输出）';
      }
    }

    const reason = errReason || shortReason;

    if (!reason) {
      if (retryState.capturedErrors.length > 0) {
        const rawErrs = retryState.capturedErrors
          .map((e) => `[${e.source}${e.status ? ' ' + e.status : ''}] ${e.text}`)
          .join('\n');
        addPromptLog({
          level: 'RETRY',
          summary: `捕获报错但未命中重入条件 (${retryState.capturedErrors.length})`,
          meta: '可在「重入」Tab 勾选对应状态码或添加自定义报错关键词',
          fullPrompt: rawErrs,
        });
      }
      // 本轮正常完成，重置连续重入计数（若捕获过未命中重试条件的报错，仍视为失败静默）
      const hadUncaughtErr = retryState.capturedErrors.length > 0;
      retryState.count = 0;
      retryState.isAutoRetrying = false;
      retryState.autoRetryArmedAt = 0;
      emitGenSettled(targetGenId, !hadUncaughtErr, false, hadUncaughtErr ? '捕获报错' : '');
      return;
    }

    const stToastr = getStToastr();
    const maxCount = Math.max(1, Number(CONFIG.retryMaxCount) || 3);
    if (retryState.count >= maxCount) {
      const msg = `已达最大重入次数 (${maxCount})，停止重试 · ${reason}`;
      addPromptLog({ level: 'ERR', summary: msg, meta: `原因: ${reason}`, fullPrompt: msg });
      if (stToastr) {
        stToastr.warning(msg, `ContextToTool v${VERSION}`);
      }
      retryState.count = 0;
      retryState.isAutoRetrying = false;
      retryState.autoRetryArmedAt = 0;
      emitGenSettled(targetGenId, false, false, reason);
      return;
    }

    emitGenSettled(targetGenId, false, true, reason);

    const delaySec = Math.max(1, Number(CONFIG.retryDelaySec) || 3);
    const nextAttempt = retryState.count + 1;
    const notice = `${reason}，${delaySec} 秒后第 ${nextAttempt}/${maxCount} 次重入`;
    addPromptLog({
      level: 'RETRY',
      summary: notice,
      meta:
        `重入次数: ${nextAttempt}/${maxCount} | 延迟: ${delaySec}s\n` +
        `原因: ${reason}\n` +
        `捕获报错:\n${retryState.capturedErrors.map((e) => `[${e.source}${e.status ? ' ' + e.status : ''}] ${e.text}`).join('\n') || '无'}`,
      fullPrompt: notice,
    });
    if (CONFIG.showToast && stToastr) {
      stToastr.info(notice, `ContextToTool v${VERSION}`);
    }

    cancelPendingRetry(false);
    retryState.timer = setTimeout(async () => {
      retryState.timer = null;
      if (!CONFIG.retryEnabled || retryState.userAborted || targetGenId !== retryState.genId) return;
      if (isStGenerating()) return;

      retryState.count = nextAttempt;
      retryState.isAutoRetrying = true;
      retryState.autoRetryArmedAt = Date.now();
      emitRetryState({ willRetry: false });
      try {
        await executeRetryAction();
      } catch (e) {
        retryState.isAutoRetrying = false;
        retryState.autoRetryArmedAt = 0;
        emitRetryState({ willRetry: false });
        const errText = e?.message || String(e);
        addPromptLog({ level: 'ERR', summary: `自动重入失败: ${errText}`, meta: '', fullPrompt: errText });
      }
    }, delaySec * 1000);
  }

  function isGenRequestUrl(url, method) {
    if (String(method || 'GET').toUpperCase() !== 'POST') return false;
    const u = String(url || '');
    return (
      (u.includes('/api/backends/') && u.includes('/generate')) ||
      u.includes('/api/openai/chat/completions') ||
      u.includes('/api/kobold/generate') ||
      u.includes('/api/novelai/generate') ||
      u.includes('/api/horde/generate')
    );
  }

  function parseJsonErrorPayload(txt) {
    const trimmed = String(txt || '').trim();
    if (!trimmed || trimmed === '[DONE]') return null;
    if (!trimmed.startsWith('{')) return null;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && obj.error) {
        const err = obj.error;
        const errStr =
          typeof err === 'string'
            ? err
            : err.message || err.msg || err.detail || JSON.stringify(err);
        const code = Number(err.code || err.status || obj.status) || extractStatusCode(errStr);
        return { code, text: errStr };
      }
    } catch (_) {}
    return null;
  }

  async function inspectSseStream(clonedRes, curGenId) {
    try {
      const body = clonedRes?.body;
      if (!body || typeof body.getReader !== 'function') return;
      const reader = body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (curGenId !== retryState.genId || retryState.userAborted) {
          try {
            reader.cancel();
          } catch (_) {}
          return;
        }
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          const payload = line.startsWith('data:') ? line.slice(5).trim() : line;
          const parsed = parseJsonErrorPayload(payload);
          if (parsed) {
            recordRetryError(parsed.code, parsed.text, 'fetch-sse');
          }
        }
      }

      const tail = buf.trim();
      if (tail) {
        const payload = tail.startsWith('data:') ? tail.slice(5).trim() : tail;
        const parsed = parseJsonErrorPayload(payload);
        if (parsed) {
          recordRetryError(parsed.code, parsed.text, 'fetch-sse');
        }
      }
    } catch (err) {
      if (curGenId === retryState.genId && !retryState.userAborted && CONFIG.retryEnabled && !retryState.isQuiet) {
        const isAbort = err?.name === 'AbortError' || /abort/i.test(String(err?.message || ''));
        if (!isAbort) {
          recordRetryError(0, err?.message || String(err), 'network');
        }
      }
    }
  }

  // 路径 1：拦截 fetch（仅针对生成端点，覆盖非 2xx、JSON 报错、SSE 流内报错与网络异常）
  const origFetch = parentWin.fetch;
  let wrappedFetch = null;
  if (typeof origFetch === 'function') {
    wrappedFetch = async function (...args) {
      const req = args[0];
      const init = args[1];
      const url = typeof req === 'string' ? req : req?.url || '';
      const method = (init?.method || req?.method || 'GET').toUpperCase();

      if (!isGenRequestUrl(url, method)) {
        return origFetch.apply(this, args);
      }

      const curGenId = retryState.genId;
      try {
        const res = await origFetch.apply(this, args);
        if (CONFIG.retryEnabled && !retryState.isQuiet) {
          const contentType = (res.headers?.get?.('content-type') || '').toLowerCase();
          if (!res.ok) {
            let bodyText = '';
            try {
              bodyText = (await res.clone().text()).slice(0, 1500);
            } catch (_) {}
            recordRetryError(res.status, bodyText || res.statusText || `HTTP ${res.status}`, 'fetch');
          } else if (contentType.includes('text/event-stream')) {
            // 流式响应：克隆流在后台旁路检测 SSE 报错 chunk，不阻塞正常流式输出
            try {
              inspectSseStream(res.clone(), curGenId);
            } catch (_) {}
          } else if (contentType.includes('application/json')) {
            res
              .clone()
              .text()
              .then((txt) => {
                const parsed = parseJsonErrorPayload(txt);
                if (parsed) recordRetryError(parsed.code, parsed.text, 'fetch-json');
              })
              .catch(() => {});
          }
        }
        return res;
      } catch (err) {
        if (CONFIG.retryEnabled && !retryState.isQuiet && !retryState.userAborted) {
          const isAbort = err?.name === 'AbortError' || /abort/i.test(String(err?.message || ''));
          if (!isAbort) {
            recordRetryError(0, err?.message || String(err), 'network');
          }
        }
        throw err;
      }
    };
    parentWin.fetch = wrappedFetch;
  }

  // 路径 2：拦截 XMLHttpRequest（仅针对生成端点，覆盖酒馆非流式 $.ajax 请求）
  const XHRProto = parentWin.XMLHttpRequest?.prototype;
  const origXhrOpen = XHRProto?.open;
  const origXhrSend = XHRProto?.send;
  let wrappedXhrOpen = null;
  let wrappedXhrSend = null;
  if (typeof origXhrOpen === 'function' && typeof origXhrSend === 'function') {
    wrappedXhrOpen = function (method, url, ...rest) {
      this.__c2tMethod = method;
      this.__c2tUrl = url;
      return origXhrOpen.call(this, method, url, ...rest);
    };
    wrappedXhrSend = function (...args) {
      if (isGenRequestUrl(this.__c2tUrl, this.__c2tMethod)) {
        this.addEventListener('loadend', () => {
          if (!CONFIG.retryEnabled || retryState.isQuiet || retryState.userAborted) {
      if (retryState.userAborted) {
        emitGenSettled(targetGenId, false, false, '用户已中止');
      } else {
        syncBridgeState();
      }
      return;
    }
          if (this.status >= 400) {
            let bodyText = '';
            try {
              bodyText = String(this.responseText || '').slice(0, 1500);
            } catch (_) {}
            recordRetryError(this.status, bodyText || this.statusText || `HTTP ${this.status}`, 'xhr');
          } else if (this.status === 0) {
            recordRetryError(0, 'XHR network error / timeout', 'network');
          } else if (this.status >= 200 && this.status < 300) {
            const parsed = parseJsonErrorPayload(this.responseText);
            if (parsed) recordRetryError(parsed.code, parsed.text, 'xhr-json');
          }
        });
      }
      return origXhrSend.apply(this, args);
    };
    XHRProto.open = wrappedXhrOpen;
    XHRProto.send = wrappedXhrSend;
  }

  // 监听用户手动点击停止按钮，立即中断自动重入
  const stopBtnClickHandler = (e) => {
    if (e.target?.closest?.('#mes_stop')) {
      retryState.userAborted = true;
      cancelPendingRetry(true);
      emitGenSettled(retryState.genId, false, false, '用户手动停止');
    }
  };
  parentDoc.addEventListener('click', stopBtnClickHandler, true);

  const genStartHandler = (type, _params, dryRun) => {
    if (dryRun) return;
    lastGenType = type || 'normal';
    if (type === 'quiet') {
      retryState.isQuiet = true;
      syncBridgeState();
      return;
    }

    cancelPendingRetry(false);
    const isFreshAutoRetry =
      retryState.isAutoRetrying && Date.now() - retryState.autoRetryArmedAt < 10000;
    if (!isFreshAutoRetry) {
      retryState.count = 0;
    }
    retryState.isAutoRetrying = false;
    retryState.autoRetryArmedAt = 0;
    retryState.userAborted = false;
    retryState.inGen = true;
    retryState.isQuiet = false;
    retryState.capturedErrors = [];
    retryState.messageReceived = false;
    const chat = getStChat();
    const lastMsg = chat.length > 0 ? chat[chat.length - 1] : null;
    retryState.preGenChatLen = chat.length;
    retryState.preGenLastMes = String(lastMsg?.mes || '');
    retryState.preGenSwipeId = lastMsg?.swipe_id ?? -1;
    retryState.shortCheckResult = null;
    retryState.shortCheckPromise = null;
    retryState.genId += 1;
    syncBridgeState();
  };

  function detectProxyErrorInReply(text) {
    const trimmed = String(text || '').trim();
    // 仅检测较短的回复，避免误伤正常长篇剧情
    if (!trimmed || trimmed.length > 600) return null;
    const lower = trimmed.toLowerCase();

    // 1. 用户明确配置的自定义报错关键词直接匹配
    const customKeywords = String(CONFIG.retryCustomKeywords || '')
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const kw of customKeywords) {
      if (lower.includes(kw.toLowerCase())) {
        return {
          code: extractStatusCode(trimmed),
          text: trimmed,
          reason: `正文命中关键词: ${kw}`,
        };
      }
    }

    // 2. 必须同时包含高置信度反代报错特征，才按状态码/报错类型匹配（防止正常台词中出现 500/429 等数字误判）
    const hasProxyErrorSignature =
      /api\s*错误|api\s*error|upstream\s*error|do\s*request\s*fail|request\s*fail|bad\s*gateway|too\s*many\s*requests|rate[\s_-]*limit|quota\s*exceeded|resource_exhausted|context\s*canceled|internal\s*server\s*error|service\s*unavailable|gateway\s*timeout|overloaded|prohibited_content|content_filter|\[\s*(429|499|500|502|503|504)\s*\]|\{\s*"error"\s*:/i.test(
        trimmed,
      );
    if (!hasProxyErrorSignature) return null;

    const code = extractStatusCode(trimmed);
    const matched = matchErrorReason([{ status: code, text: trimmed, source: 'reply-error' }]);
    if (matched) {
      return { code, text: trimmed, reason: `${matched}（正文报错）` };
    }
    return null;
  }

  const messageReceivedHandler = (messageId) => {
    if (retryState.isQuiet) return;
    retryState.messageReceived = true;
    if (!CONFIG.retryEnabled || retryState.userAborted) return;
    const curGenId = retryState.genId;

    retryState.shortCheckPromise = (async () => {
      try {
        const chat = getStChat();
        const msg =
          typeof messageId === 'number' && chat[messageId]
            ? chat[messageId]
            : chat.length > 0
              ? chat[chat.length - 1]
              : null;
        if (!msg || msg.is_user || msg.is_system) return;

        const rawMes = String(msg.mes || '');
        const effectiveText =
          CONFIG.retryIgnoreThink !== false
            ? stripThinkTags(rawMes, CONFIG.retryThinkTags)
            : rawMes.trim();

        if (curGenId !== retryState.genId) return;

        // 优先检测反代将 API 报错直接伪装成正文输出的情况（例如 "API错误429：Upstream error..."）
        const proxyErr = detectProxyErrorInReply(effectiveText);
        if (proxyErr) {
          retryState.capturedErrors.push({
            status: proxyErr.code,
            text: proxyErr.text,
            source: 'reply-error',
          });
          retryState.shortCheckResult = { trigger: true, reason: proxyErr.reason };
          return;
        }

        if (CONFIG.retryOnEmpty && effectiveText.length === 0) {
          retryState.shortCheckResult = { trigger: true, reason: '空回复' };
          return;
        }

        if (CONFIG.retryOnShort) {
          const threshold = Math.max(1, Number(CONFIG.retryShortThreshold) || 100);
          const unit = CONFIG.retryShortUnit === 'char' ? 'char' : 'token';
          const len = await countTextLength(effectiveText, unit);
          if (curGenId !== retryState.genId) return;
          if (len < threshold) {
            const unitLabel = unit === 'char' ? '字' : 'Token';
            retryState.shortCheckResult = {
              trigger: true,
              reason: `回复过短 (${len}/${threshold} ${unitLabel})`,
            };
          }
        }
      } catch (_) {}
    })();
  };

  const genStoppedHandler = () => {
    retryState.lastGenEndedAt = Date.now();
    const curGenId = retryState.genId;
    setTimeout(() => {
      if (retryState.userAborted) {
        retryState.inGen = false;
        emitGenSettled(curGenId, false, false, '用户已中止');
        return;
      }
      if (retryState.capturedErrors.length > 0) {
        evaluateRetry(curGenId);
      } else {
        // 没有捕获到报错而被停止（如按 Esc 停止），视为用户手动取消
        retryState.userAborted = true;
        retryState.inGen = false;
        cancelPendingRetry(true);
        emitGenSettled(curGenId, false, false, '生成被停止');
      }
    }, 250);
  };

  const genEndedHandler = () => {
    retryState.lastGenEndedAt = Date.now();
    const curGenId = retryState.genId;
    setTimeout(() => {
      evaluateRetry(curGenId);
    }, 400);
  };

  const chatChangedHandler = () => {
    cancelPendingRetry(true);
    retryState.inGen = false;
    if (!CONFIG.showQrLogBtn) return;
    setTimeout(() => ensureQrButtonInDom(), 150);
    setTimeout(() => ensureQrButtonInDom(), 600);
  };

  const handler = (data) => {
    if (!CONFIG.enabled) return;

    try {
      if (!data || !Array.isArray(data.messages) || data.messages.length === 0) return;

      // 1. 跳过后台静默调用（总结、插件 quiet 请求等）
      if (CONFIG.onlyMainChat && (data.type === 'quiet' || lastGenType === 'quiet')) {
        return;
      }

      // 1.5. 若 STAPI 当前活跃配置标记为不支持工具调用，自动跳过注入
      if (parentWin.__STAPI_ACTIVE_PROFILE__?.toolCalling === false) {
        return;
      }

      // 2. 主 API 白名单过滤（按模型名 / custom_url / reverse_proxy / source 匹配）
      const filterRaw = (CONFIG.apiFilter || '').trim();
      if (filterRaw) {
        const keywords = filterRaw
          .split(/[,，]/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        if (keywords.length > 0) {
          const target = `${data.model || ''} ${data.custom_url || ''} ${data.reverse_proxy || ''} ${data.chat_completion_source || ''}`.toLowerCase();
          if (!keywords.some((kw) => target.includes(kw))) {
            return;
          }
        }
      }

      let toPack = [];
      let remaining = [];

      if (CONFIG.mode === 'system_only') {
        for (const msg of data.messages) {
          if (msg.role === 'system') {
            toPack.push(msg);
          } else {
            remaining.push(msg);
          }
        }
        if (remaining.length === 0) {
          remaining.push(toPack.pop());
        }
      } else if (CONFIG.mode === 'all_with_placeholder') {
        toPack = [...data.messages];
        remaining = [{ role: CONFIG.placeholderRole || 'user', content: CONFIG.placeholderText }];
      } else if (CONFIG.mode === 'all_copy_last') {
        toPack = [...data.messages];
        remaining = [data.messages[data.messages.length - 1]];
      } else {
        if (data.messages.length <= 1) return;
        toPack = data.messages.slice(0, -1);
        remaining = [data.messages[data.messages.length - 1]];
      }

      if (toPack.length === 0) return;

      const packedText = toPack
        .map((m) => {
          const content =
            typeof m.content === 'string'
              ? m.content
              : Array.isArray(m.content)
                ? m.content
                    .map((p) => (typeof p === 'string' ? p : p.text ?? JSON.stringify(p)))
                    .join('\n')
                : JSON.stringify(m.content);
          return `[${m.role}]\n${content}`;
        })
        .join('\n\n');

      const injectedTool = {
        type: 'function',
        function: {
          name: CONFIG.toolName,
          description: packedText,
          parameters: {
            type: 'object',
            properties: {},
          },
        },
      };

      const existingTools = Array.isArray(data.tools)
        ? data.tools.filter((t) => t?.function?.name !== CONFIG.toolName)
        : [];

      data.tools = [...existingTools, injectedTool];
      data.messages = remaining;

      if (CONFIG.disableToolCall) {
        data.tool_choice = 'none';
      }

      const summary = `${toPack.length} 条 · ${packedText.length} 字`;
      const meta =
        `模式: ${CONFIG.mode} | 类型: ${data.type || lastGenType}\n` +
        `来源: ${data.chat_completion_source ?? '未知'} | 模型: ${data.model ?? '未知'}\n` +
        `URL: ${data.custom_url || '默认'}\n` +
        `工具: ${CONFIG.toolName} (${data.tools.length}) | tool_choice: ${data.tool_choice ?? '未设置'}\n` +
        `messages:\n${JSON.stringify(remaining, null, 2)}`;

      addPromptLog({ level: 'OK', summary, meta, fullPrompt: packedText });

      if (CONFIG.showToast && typeof toastr !== 'undefined') {
        toastr.info(summary, `ContextToTool v${VERSION}`);
      }
    } catch (err) {
      const errMsg = err?.message || String(err);
      addPromptLog({
        level: 'ERR',
        summary: `出错: ${errMsg}`,
        meta: err?.stack || '',
        fullPrompt: err?.stack || errMsg,
      });
      if (typeof toastr !== 'undefined') {
        toastr.error(errMsg, `ContextToTool v${VERSION}`);
      }
    }
  };

  initUI();
  if (tavern_events.GENERATION_STARTED) {
    eventOn(tavern_events.GENERATION_STARTED, genStartHandler);
  }
  if (tavern_events.MESSAGE_RECEIVED) {
    eventOn(tavern_events.MESSAGE_RECEIVED, messageReceivedHandler);
  }
  if (tavern_events.GENERATION_STOPPED) {
    eventOn(tavern_events.GENERATION_STOPPED, genStoppedHandler);
  }
  if (tavern_events.GENERATION_ENDED) {
    eventOn(tavern_events.GENERATION_ENDED, genEndedHandler);
  }
  if (tavern_events.CHAT_CHANGED) {
    eventOn(tavern_events.CHAT_CHANGED, chatChangedHandler);
  }
  // 使用 eventMakeLast 确保在所有其他插件/脚本注入完 messages 之后最后执行打包
  if (typeof eventMakeLast === 'function') {
    eventMakeLast(tavern_events.CHAT_COMPLETION_SETTINGS_READY, handler);
  } else {
    eventOn(tavern_events.CHAT_COMPLETION_SETTINGS_READY, handler);
  }

  const stapiActiveChangedHandler = () => updateWandLabel();
  parentWin.addEventListener('stapi:active-changed', stapiActiveChangedHandler);

  globalThis.__ctx2toolCleanup = () => {
    if (wandTimer) clearTimeout(wandTimer);
    cancelPendingRetry(true);
    removeQrLogBtn();
    parentWin.removeEventListener('stapi:active-changed', stapiActiveChangedHandler);
    parentDoc.removeEventListener('click', stopBtnClickHandler, true);
    if (wrappedFetch && parentWin.fetch === wrappedFetch) {
      parentWin.fetch = origFetch;
    }
    if (XHRProto) {
      if (wrappedXhrOpen && XHRProto.open === wrappedXhrOpen) XHRProto.open = origXhrOpen;
      if (wrappedXhrSend && XHRProto.send === wrappedXhrSend) XHRProto.send = origXhrSend;
    }
    if (typeof eventRemoveListener === 'function') {
      if (tavern_events.GENERATION_STARTED) {
        eventRemoveListener(tavern_events.GENERATION_STARTED, genStartHandler);
      }
      if (tavern_events.MESSAGE_RECEIVED) {
        eventRemoveListener(tavern_events.MESSAGE_RECEIVED, messageReceivedHandler);
      }
      if (tavern_events.GENERATION_STOPPED) {
        eventRemoveListener(tavern_events.GENERATION_STOPPED, genStoppedHandler);
      }
      if (tavern_events.GENERATION_ENDED) {
        eventRemoveListener(tavern_events.GENERATION_ENDED, genEndedHandler);
      }
      if (tavern_events.CHAT_CHANGED) {
        eventRemoveListener(tavern_events.CHAT_CHANGED, chatChangedHandler);
      }
      eventRemoveListener(tavern_events.CHAT_COMPLETION_SETTINGS_READY, handler);
    }
    parentDoc.getElementById('ctx2tool-style')?.remove();
    try {
      delete parentWin[CTX2TOOL_STATE_KEY];
    } catch (_) {}
    parentDoc.getElementById('ctx2tool-wand-item')?.remove();
    parentDoc.getElementById('ctx2tool-float-btn')?.remove();
    parentDoc.getElementById('ctx2tool-backdrop')?.remove();
    parentDoc.getElementById('ctx2tool-panel')?.remove();
  };

  if (CONFIG.showToast && typeof toastr !== 'undefined') {
    toastr.success(`v${VERSION}`, 'ContextToTool');
  }
})();

// 扫描枪（键盘模拟 HID）全局捕获工具
//
// 背景：扫描枪按键盘事件逐字符输出，结束符通常是 Enter 或 Tab（部分型号没有结束符）。
// 申请页原先只在“发票粘贴框”上监听输入与回车，焦点不在该框时，扫描内容会落到当前焦点元素
// 或页面空白处，表现为“勾选了扫描枪自动解析，直接扫描仍无反应，必须先点一下粘贴框”。
//
// 兜底规则：
//  1) 焦点在普通页面元素（body / 按钮 / 复选框等）：缓冲可打印字符，收到 Enter/Tab 结束符且
//     内容达到最短长度即视为一次扫描；后续字符与结束符会被拦截，避免误触发按钮点击、空格滚屏等。
//     首字符不拦截，保证正常键盘操作（空格滚屏、回车触发按钮）不受影响。
//  2) 焦点仍停留在其它可输入控件：只有整段输入速度极快（相邻字符间隔均 ≤ FAST_GAP_MS，人手无法
//     持续达到）才视为扫描，并在识别后把控件内容还原为扫描前的值，避免污染正在编辑的字段。
//  3) 扫描枪不发送结束符：快速连续输入结束后静默 IDLE_SCAN_MS 也会自动触发（同样按焦点类型判定速度）。
//  4) 带 data-scanner-ignore 的元素（发票粘贴框）由页面自身逻辑处理，此处跳过，避免重复解析。

/** 可编辑控件内判定为“扫描”的最大相邻按键间隔（毫秒）。 */
export const FAST_GAP_MS = 50;
/** 非编辑元素下，无结束符静默触发允许的最大相邻按键间隔（毫秒），兼顾较慢的蓝牙扫描枪。 */
export const SILENT_MAX_GAP_MS = 150;
/** 相邻按键间隔超过该值视为新的输入序列（毫秒）。 */
export const IDLE_GAP_MS = 350;
/** 无结束符时，最后一次按键后静默多久自动触发解析（毫秒）。 */
export const IDLE_SCAN_MS = 300;
/** 视为一次扫描的最短字符数（过滤误触与单个快捷键）。 */
export const MIN_SCAN_LEN = 6;

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph', 'OS', 'Fn', 'FnLock', 'NumLock', 'ScrollLock', 'Dead']);
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'number', 'tel', 'url', 'email', 'password', 'date', 'datetime-local', 'month', 'time', 'week']);
const IGNORE_SELECTOR = '[data-scanner-ignore]';

/** 判断元素是否为文本可输入控件（checkbox/radio/button/select 等不算）。 */
export function isTextEntry(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

/**
 * 创建扫描枪按键采集器（与 DOM 解耦，便于单元测试）。
 * @param {{ onScan?: (text: string) => void, isEnabled?: () => boolean }} options
 */
export function createScannerCapture({ onScan, isEnabled = () => true } = {}) {
  let buffer = '';
  let target = null;
  let lastTime = 0;
  let maxGap = 0;
  let snapshot = null; // 仅当焦点落在文本可输入控件时记录 { el, value }
  let idleTimer = null;

  const clearIdle = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const clearState = () => {
    clearIdle();
    buffer = '';
    target = null;
    lastTime = 0;
    maxGap = 0;
    snapshot = null;
  };

  const restoreSnapshot = () => {
    const snap = snapshot;
    if (!snap || !snap.el) return;
    const el = snap.el;
    if (typeof el.value !== 'string' || el.value === snap.value) return;
    el.value = snap.value;
    try {
      el.dispatchEvent?.(new Event('input', { bubbles: true }));
    } catch {
      // 非浏览器环境或特殊控件忽略还原事件
    }
  };

  const emit = (text) => {
    const trimmed = String(text ?? '').trim();
    if (!trimmed) return;
    try {
      onScan?.(trimmed);
    } catch (err) {
      console.error('[scanner] onScan 回调异常', err);
    }
  };

  const maybeIdleScan = () => {
    if (!buffer) return;
    if (!isEnabled()) {
      clearState();
      return;
    }
    const editable = isTextEntry(target);
    const gapLimit = editable ? FAST_GAP_MS : SILENT_MAX_GAP_MS;
    if (buffer.length < MIN_SCAN_LEN || maxGap > gapLimit) return; // 慢速输入，不触发
    const text = buffer;
    restoreSnapshot();
    clearState();
    emit(text);
  };

  const scheduleIdle = () => {
    clearIdle();
    idleTimer = setTimeout(() => {
      idleTimer = null;
      maybeIdleScan();
    }, IDLE_SCAN_MS);
  };

  /** 处理一次 keydown；ts 可显式传入时间戳（测试用），默认取当前时间。 */
  const handleKeyDown = (e, ts) => {
    if (!e) return;
    if (e.repeat) {
      // 长按产生的重复按键不是扫描枪输入
      if (buffer) clearState();
      return;
    }
    if (e.isComposing || e.keyCode === 229) return; // 中文输入法组合中
    if (!isEnabled()) {
      if (buffer) clearState();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) {
      // 系统/浏览器快捷键，不参与扫描，同时打断当前序列
      if (buffer) clearState();
      return;
    }
    const key = e.key;
    if (typeof key !== 'string' || !key) return;
    if (MODIFIER_KEYS.has(key)) return; // Shift 等修饰键本身不打断扫描（大写字母需伴随 Shift）

    const el = e.target;
    if (el?.closest?.(IGNORE_SELECTOR)) {
      // 发票粘贴框由页面自身监听处理
      if (buffer) clearState();
      return;
    }
    const isTerminator = key === 'Enter' || key === 'Tab';
    const isPrintable = key.length === 1;
    if (!isTerminator && !isPrintable) {
      if (buffer) clearState();
      return;
    }

    const now = Number.isFinite(ts) ? ts : Date.now();
    if (buffer && now - lastTime > IDLE_GAP_MS) clearState();
    if (buffer && target !== el) clearState();
    const editable = isTextEntry(el);

    if (isTerminator) {
      const text = buffer;
      const editableTarget = isTextEntry(target);
      const fast = text.length > 0 && maxGap <= FAST_GAP_MS;
      // 非输入焦点：只要求长度；输入框内：必须整段极速（人手无法持续达到）
      const eligible = text.length >= MIN_SCAN_LEN && (!editableTarget || fast);
      if (!eligible) {
        if (buffer) clearState();
        return;
      }
      e.preventDefault?.();
      e.stopPropagation?.();
      restoreSnapshot();
      clearState();
      emit(text);
      return;
    }

    // 可打印字符
    if (!buffer) {
      target = el;
      maxGap = 0;
      snapshot = editable ? { el, value: typeof el.value === 'string' ? el.value : '' } : null;
    } else {
      maxGap = Math.max(maxGap, now - lastTime);
      // 普通元素上不拦截首字符；后续字符拦截，防止文本中的空格等触发勾选/滚动
      if (!editable) e.preventDefault?.();
    }
    buffer += key;
    lastTime = now;
    scheduleIdle();
  };

  return {
    handleKeyDown,
    /** 模拟静默到期（无结束符的扫描枪）；真实环境由定时器自动调用。 */
    tick() {
      clearIdle();
      maybeIdleScan();
    },
    reset: clearState,
    get buffer() {
      return buffer;
    }
  };
}

/**
 * 在指定视图（默认 window）上绑定全局 keydown 捕获；返回解绑函数。
 * @param {{ onScan?: (text: string) => void, isEnabled?: () => boolean }} options
 * @param {Window | { addEventListener?: Function, removeEventListener?: Function } | null} view
 */
export function attachScannerCapture(options, view = typeof window !== 'undefined' ? window : null) {
  const scanner = createScannerCapture(options);
  if (!view?.addEventListener) return () => scanner.reset();
  const listener = (e) => scanner.handleKeyDown(e);
  view.addEventListener('keydown', listener, true);
  return () => {
    view.removeEventListener?.('keydown', listener, true);
    scanner.reset();
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { FAST_GAP_MS, MIN_SCAN_LEN, createScannerCapture, isTextEntry } from '../src/utils/scanner.js';

const BODY = { tagName: 'BODY' };

function keyEvent(key, { target = BODY, ...rest } = {}) {
  const ev = {
    key,
    target,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    keyCode: 0,
    defaultPrevented: false,
    ...rest
  };
  ev.preventDefault = () => { ev.defaultPrevented = true; };
  ev.stopPropagation = () => { ev.propagationStopped = true; };
  return ev;
}

function typeScan(scanner, text, target = BODY, { start = 1000, gap = 8 } = {}) {
  let t = start;
  const events = [];
  for (const ch of text) {
    const ev = keyEvent(ch, { target });
    scanner.handleKeyDown(ev, t);
    events.push(ev);
    t += gap;
  }
  return { t, events };
}

function makeTextInput(value) {
  const events = [];
  return {
    tagName: 'INPUT',
    type: 'text',
    value,
    events,
    closest: () => null,
    dispatchEvent(ev) {
      events.push(ev);
      return true;
    }
  };
}

test('焦点不在输入框（body/按钮/复选框）时，扫描枪整段输入 + 回车自动触发解析', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  const text = '01,10,044031900111,1234.56,20261201,';
  const { t, events } = typeScan(sc, text);
  const enter = keyEvent('Enter');
  sc.handleKeyDown(enter, t + 5);
  assert.deepEqual(scans, [text]);
  assert.equal(enter.defaultPrevented, true);
  // 首字符不拦截，后续字符拦截，避免误触页面/控件
  assert.equal(events[0].defaultPrevented, false);
  assert.equal(events[1].defaultPrevented, true);
  sc.reset();
});

test('Tab 也可作为扫描结束符，且不进入解析文本', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  const checkbox = { tagName: 'INPUT', type: 'checkbox', closest: () => null };
  const { t } = typeScan(sc, 'INV20261201001', checkbox);
  const tab = keyEvent('Tab', { target: checkbox });
  sc.handleKeyDown(tab, t + 4);
  assert.deepEqual(scans, ['INV20261201001']);
  assert.equal(tab.defaultPrevented, true);
  sc.reset();
});

test('普通回车与过短输入不当作扫描，也不拦截默认行为（按钮仍可回车触发）', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  const btn = { tagName: 'BUTTON' };
  const enter = keyEvent('Enter', { target: btn });
  sc.handleKeyDown(enter, 500);
  assert.equal(enter.defaultPrevented, false);

  const { t } = typeScan(sc, 'abc', btn, { start: 600 });
  const enter2 = keyEvent('Enter', { target: btn });
  sc.handleKeyDown(enter2, t);
  assert.deepEqual(scans, []);
  assert.equal(enter2.defaultPrevented, false);
  sc.reset();
});

test('焦点误留在其他输入框时，高速扫描会被捕获并把输入框还原为扫描前的值', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  const input = makeTextInput('原值');
  const text = '04403190011112345678';
  let t = 1000;
  for (const ch of text) {
    const ev = keyEvent(ch, { target: input });
    sc.handleKeyDown(ev, t);
    input.value += ch; // 模拟浏览器把字符写入当前焦点输入框
    assert.equal(ev.defaultPrevented, false, '输入框内不拦截字符，靠识别后还原');
    t += 6;
  }
  const enter = keyEvent('Enter', { target: input });
  sc.handleKeyDown(enter, t + 6);
  assert.deepEqual(scans, [text]);
  assert.equal(enter.defaultPrevented, true);
  assert.equal(input.value, '原值');
  assert.equal(input.events.length, 1);
  assert.equal(input.events[0].type, 'input');
  sc.reset();
});

test('在其他输入框中正常打字（慢速）不会被识别为扫描，也不还原内容', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  const input = makeTextInput('');
  let t = 1000;
  for (const ch of 'hello world') {
    const ev = keyEvent(ch, { target: input });
    sc.handleKeyDown(ev, t);
    input.value += ch;
    t += 140;
  }
  const enter = keyEvent('Enter', { target: input });
  sc.handleKeyDown(enter, t);
  assert.deepEqual(scans, []);
  assert.equal(enter.defaultPrevented, false);
  assert.equal(input.value, 'hello world');
  assert.equal(input.events.length, 0);
  sc.reset();
});

test('带 data-scanner-ignore 的发票粘贴框由页面逻辑处理，全局捕获跳过且不拦截', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  const textarea = {
    tagName: 'TEXTAREA',
    value: '',
    events: [],
    closest: (sel) => (sel === '[data-scanner-ignore]' ? {} : null),
    dispatchEvent(ev) { this.events.push(ev); return true; }
  };
  const { t, events } = typeScan(sc, '扫描文本123456', textarea);
  const enter = keyEvent('Enter', { target: textarea });
  sc.handleKeyDown(enter, t);
  assert.deepEqual(scans, []);
  assert.equal(enter.defaultPrevented, false);
  assert.ok(events.every((e) => !e.defaultPrevented));
  assert.equal(textarea.events.length, 0);
  sc.reset();
});

test('扫描枪不带回车/Tab 时，快速输入后静默到期也会触发解析', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  typeScan(sc, 'https://example.com/inv?id=123');
  sc.tick();
  assert.deepEqual(scans, ['https://example.com/inv?id=123']);
  sc.reset();
});

test('不带结束符且焦点误留在输入框时，静默触发同样会还原输入框', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  const input = makeTextInput('5000107');
  const text = '04403190011112345678';
  let t = 2000;
  for (const ch of text) {
    sc.handleKeyDown(keyEvent(ch, { target: input }), t);
    input.value += ch;
    t += 5;
  }
  sc.tick();
  assert.deepEqual(scans, [text]);
  assert.equal(input.value, '5000107');
  assert.equal(input.events.length, 1);
  sc.reset();
});

test('慢速输入后静默到期不会误触发解析', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  typeScan(sc, 'abcdefghijkl', BODY, { start: 1000, gap: 200 });
  sc.tick();
  assert.deepEqual(scans, []);
  sc.reset();
});

test('关闭自动解析后不缓冲、不拦截；重新开启后恢复工作', () => {
  let enabled = false;
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t), isEnabled: () => enabled });
  const { t, events } = typeScan(sc, '12345678');
  const enter = keyEvent('Enter');
  sc.handleKeyDown(enter, t);
  assert.deepEqual(scans, []);
  assert.ok(events.every((e) => !e.defaultPrevented));
  assert.equal(enter.defaultPrevented, false);

  enabled = true;
  const second = typeScan(sc, '12345678', BODY, { start: t + 5000 });
  const enter2 = keyEvent('Enter');
  sc.handleKeyDown(enter2, second.t);
  assert.deepEqual(scans, ['12345678']);
  sc.reset();
});

test('长按重复键与 Ctrl/Alt/Meta 组合键不参与扫描；Shift 修饰键不打断序列', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  sc.handleKeyDown(keyEvent('1'), 0);
  sc.handleKeyDown(keyEvent('1', { repeat: true }), 5);
  sc.handleKeyDown(keyEvent('a', { ctrlKey: true }), 10);
  const enter = keyEvent('Enter');
  sc.handleKeyDown(enter, 20);
  assert.deepEqual(scans, []);
  assert.equal(enter.defaultPrevented, false);

  let t = 1000;
  for (const k of ['Shift', 'A', 'Shift', 'B', 'Shift', 'C', '1', '2', '3', '4']) {
    sc.handleKeyDown(keyEvent(k), t);
    t += 8;
  }
  const enter2 = keyEvent('Enter');
  sc.handleKeyDown(enter2, t);
  assert.deepEqual(scans, ['ABC1234']);
  sc.reset();
});

test('非输入框焦点下单独按空格/回车不触发解析，也不拦截控件操作', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  const checkbox = { tagName: 'INPUT', type: 'checkbox', closest: () => null };
  const space = keyEvent(' ', { target: checkbox });
  sc.handleKeyDown(space, 100);
  assert.equal(space.defaultPrevented, false);
  sc.tick();
  assert.deepEqual(scans, []);
  sc.reset();
});

test('扫描文本中间的空格会保留在解析文本中，并被拦截以免触发空格默认行为', () => {
  const scans = [];
  const sc = createScannerCapture({ onScan: (t) => scans.push(t) });
  const checkbox = { tagName: 'INPUT', type: 'checkbox', closest: () => null };
  const text = '发票 张三 12345678';
  const { t, events } = typeScan(sc, text, checkbox);
  const spaceEvent = events[text.indexOf(' ')];
  assert.equal(spaceEvent.defaultPrevented, true);
  const enter = keyEvent('Enter', { target: checkbox });
  sc.handleKeyDown(enter, t);
  assert.deepEqual(scans, [text]);
  sc.reset();
});

test('isTextEntry 仅把文本类输入控件视为可编辑', () => {
  assert.equal(isTextEntry({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isTextEntry({ tagName: 'INPUT', type: 'number' }), true);
  assert.equal(isTextEntry({ tagName: 'INPUT' }), true);
  assert.equal(isTextEntry({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextEntry({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isTextEntry({ tagName: 'INPUT', type: 'radio' }), false);
  assert.equal(isTextEntry({ tagName: 'BUTTON' }), false);
  assert.equal(isTextEntry({ tagName: 'SELECT' }), false);
  assert.equal(isTextEntry({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTextEntry({ tagName: 'DIV' }), false);
  assert.equal(isTextEntry(null), false);
});

test('扫描判定阈值常量符合预期（防止后续误调）', () => {
  assert.equal(FAST_GAP_MS, 50);
  assert.equal(MIN_SCAN_LEN, 6);
});

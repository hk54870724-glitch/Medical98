import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInvoiceRow,
  isBlankInvoiceRow,
  applyParsedToInvoiceRow,
  insertParsedRow
} from '../src/utils/invoiceRows.js';

const parsed = (no, name, sp) => ({
  invoiceNo: no,
  invoiceDate: '2026-12-01',
  payerName: name,
  selfPaid: sp,
  totalAmount: sp
});

test('连续解析时每次新发票都插在最上面一行', () => {
  const rows = [];
  insertParsedRow(rows, parsed('A001', '张三', 100));
  insertParsedRow(rows, parsed('A002', '李四', 200));
  insertParsedRow(rows, parsed('A003', '王五', 300));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => r.invoiceNo), ['A003', 'A002', 'A001']);
  assert.deepEqual(rows.map(r => r.invoiceName), ['王五', '李四', '张三']);
});

test('顶部是空白占位行时复用它，不再额外插入空白行', () => {
  const rows = [createInvoiceRow()];
  insertParsedRow(rows, parsed('A001', '张三', 100));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].invoiceNo, 'A001');
  // 第二次解析顶部已有内容 → 插入新行
  insertParsedRow(rows, parsed('A002', '张三', 50));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(r => r.invoiceNo), ['A002', 'A001']);
});

test('顶部已有手填内容时也插入新行，不覆盖已填数据', () => {
  const manual = { ...createInvoiceRow(), invoiceNo: 'M001', invoiceName: '手填', selfPaid: 88 };
  const rows = [manual];
  insertParsedRow(rows, parsed('A001', '张三', 100));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].invoiceNo, 'A001');
  assert.equal(rows[1].invoiceNo, 'M001');
  assert.equal(rows[1].selfPaid, 88);
});

test('金额映射：有个人自付时现金支付与自付同值，否则仅现金支付取总金额', () => {
  const r1 = applyParsedToInvoiceRow(createInvoiceRow(), { invoiceNo: 'X1', selfPaid: 66.5, totalAmount: 100 });
  assert.equal(r1.cashPaid, 66.5);
  assert.equal(r1.selfPaid, 66.5);
  const r2 = applyParsedToInvoiceRow(createInvoiceRow(), { invoiceNo: 'X2', selfPaid: 0, totalAmount: 100 });
  assert.equal(r2.cashPaid, 100);
  assert.equal(r2.selfPaid, 0);
  const r3 = applyParsedToInvoiceRow(createInvoiceRow(), { invoiceNo: 'X3', payerName: '张三', invoiceDate: '2026-12-02' });
  assert.equal(r3.invoiceName, '张三');
  assert.equal(r3.invoiceDate, '2026-12-02');
  assert.equal(r3.cashPaid, 0);
});

test('空白行判定', () => {
  const blank = createInvoiceRow();
  assert.equal(isBlankInvoiceRow(blank), true);
  assert.equal(isBlankInvoiceRow(null), false);
  assert.equal(isBlankInvoiceRow({ ...blank, invoiceName: '  ' }), true);
  assert.equal(isBlankInvoiceRow({ ...blank, invoiceName: '张三' }), false);
  assert.equal(isBlankInvoiceRow({ ...blank, invoiceNo: 'A001' }), false);
  assert.equal(isBlankInvoiceRow({ ...blank, invoiceDate: '2026-12-01' }), false);
  assert.equal(isBlankInvoiceRow({ ...blank, selfPaid: 10 }), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { computeQuotaAdvice, isInvoiceRowComplete } from '../src/utils/quota.js';

const rates = { 1: 0.6, 2: 0.8, 3: 1 };
const getRate = (id) => rates[id] || 0;

const row = (key, no, selfPaid, typeId = 1) => ({
  key,
  invoiceName: '张三',
  invoiceNo: no,
  invoiceDate: '2026-12-01',
  selfPaid,
  typeId
});

test('条件不完整或未超限额时不给建议', () => {
  assert.equal(computeQuotaAdvice({ rows: [row('a', 'A1', 100, null)], availableAmount: 50, getRate }), null);
  const incomplete = { ...row('a', 'A1', 100), invoiceNo: '' };
  assert.equal(isInvoiceRowComplete(incomplete, getRate), false);
  assert.equal(computeQuotaAdvice({ rows: [incomplete], availableAmount: 10, getRate }), null);
  // 刚好等于可用额度不算超限
  assert.equal(computeQuotaAdvice({ rows: [row('a', 'A1', 100, 1)], availableAmount: 60, getRate }), null);
});

test('超限时计算最后录入一张（表格第1行）的最大自付建议金额', () => {
  // 表格顺序：第1行 newest（最后录入）
  const rows = [
    row('new', 'A3', 500, 1), // 500*0.6=300
    row('mid', 'A2', 500, 1), // 300
    row('old', 'A1', 600, 1)  // 360
  ];
  // 其他两张合计 660，可用 800 → 第1行剩余额度 140，比例 0.6 → 最多 233.33（233.34*0.6=140.004 超限）
  const advice = computeQuotaAdvice({ rows, availableAmount: 800, getRate });
  assert.ok(advice);
  assert.equal(advice.total, 960);
  assert.equal(advice.overAmount, 160);
  assert.equal(advice.lastKey, 'new');
  assert.equal(advice.lastInvoiceNo, 'A3');
  assert.equal(advice.otherAmount, 660);
  assert.equal(advice.remaining, 140);
  assert.equal(advice.maxSelfPaid, 233.33);
  assert.equal(advice.canFill, true);
  // 按建议金额计算不超过剩余可用额度
  assert.ok(233.33 * 0.6 <= 140 + 1e-9);
});

test('前序发票已占满额度时建议金额为 0 且不可填入', () => {
  const rows = [
    row('new', 'A3', 100, 1),
    row('old', 'A1', 1000, 1) // 600 > 500
  ];
  const advice = computeQuotaAdvice({ rows, availableAmount: 500, getRate });
  assert.ok(advice);
  assert.equal(advice.remaining, -100);
  assert.equal(advice.maxSelfPaid, 0);
  assert.equal(advice.canFill, false);
});

test('不同报销比例下按最后一张适用比例折算', () => {
  const rows = [
    row('new', 'A2', 300, 2), // 0.8 → 240
    row('old', 'A1', 500, 1)  // 0.6 → 300
  ];
  // 可用 500，其他 300，剩余 200，比例 0.8 → 250
  const advice = computeQuotaAdvice({ rows, availableAmount: 500, getRate });
  assert.ok(advice);
  assert.equal(advice.maxSelfPaid, 250);
  assert.equal(advice.total, 540);
  assert.equal(advice.overAmount, 40);
});

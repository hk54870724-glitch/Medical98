import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApprovalTree, collectGroupKeys, collectLeafIds } from '../src/utils/approvalTree.js';

const detail = (over = {}) => ({
  detailId: 1,
  applicationId: 1,
  applicationNo: 'A1',
  yearNo: 2026,
  applyDate: '2026-12-20',
  employeeNo: 'E001',
  employeeName: '张三',
  department: '财务部',
  invoiceName: '张三',
  invoiceNo: 'N1',
  invoiceDate: '2026-12-01',
  totalAmount: 100,
  selfPaid: 100,
  reimbursementRate: 0.6,
  reimbursementAmount: 60,
  ...over
});

const items = [
  detail({ detailId: 1, applicationId: 1, applicationNo: 'A1', invoiceNo: 'N1' }),
  detail({ detailId: 2, applicationId: 1, applicationNo: 'A1', invoiceNo: 'N2', totalAmount: 200, selfPaid: 200, reimbursementAmount: 120 }),
  detail({ detailId: 3, applicationId: 2, applicationNo: 'A2', applyDate: '2026-12-21', employeeNo: 'E002', employeeName: '李四', department: '信息部', invoiceNo: 'N3', totalAmount: 300, selfPaid: 300, reimbursementAmount: 180 }),
  detail({ detailId: 4, applicationId: 3, applicationNo: 'A3', yearNo: 2025, applyDate: '2025-12-20', invoiceNo: 'N4', totalAmount: 50, selfPaid: 50, reimbursementAmount: 30 })
];

test('buildApprovalTree 按 年度→报销日期→员工→申请单→明细 分层并逐层汇总', () => {
  const tree = buildApprovalTree(items);
  // 年度层：2026 在前，2025 在后
  assert.equal(tree.length, 2);
  assert.deepEqual(tree.map(n => n.label), ['2026年度', '2025年度']);
  const y2026 = tree[0];
  assert.equal(y2026.level, 'year');
  assert.equal(y2026.count, 3);
  assert.equal(y2026.invoiceAmount, 600);
  assert.equal(y2026.selfPaid, 600);
  assert.equal(y2026.reimbursementAmount, 360);
  assert.deepEqual(y2026.leafIds.sort(), [1, 2, 3]);

  // 日期层：2026-12-21 在 2026-12-20 之前（倒序）
  assert.equal(y2026.children.length, 2);
  assert.deepEqual(y2026.children.map(n => n.label), ['2026-12-21', '2026-12-20']);

  // 日期 2026-12-21：李四 1 张发票，含本层汇总
  const d21 = y2026.children[0];
  assert.equal(d21.level, 'date');
  assert.equal(d21.count, 1);
  assert.equal(d21.invoiceAmount, 300);
  assert.equal(d21.selfPaid, 300);
  assert.equal(d21.reimbursementAmount, 180);
  assert.deepEqual(d21.children.map(n => n.employeeNo), ['E002']);
  assert.equal(d21.children[0].label, '李四（E002 / 信息部）');

  // 日期 2026-12-20：张三 1 个申请单、2 张发票
  const d20 = y2026.children[1];
  assert.equal(d20.level, 'date');
  assert.equal(d20.count, 2);
  assert.equal(d20.invoiceAmount, 300);
  assert.equal(d20.selfPaid, 300);
  assert.equal(d20.reimbursementAmount, 180);
  assert.deepEqual(d20.children.map(n => n.employeeNo), ['E001']);
  assert.equal(d20.children[0].label, '张三（E001 / 财务部）');
  assert.equal(d20.children[0].count, 2);
  assert.equal(d20.children[0].reimbursementAmount, 180);

  // 申请单层：张三的申请单 A1 下 2 张发票，按明细 id 倒序
  const emp = d20.children[0];
  assert.equal(emp.children.length, 1);
  const app = emp.children[0];
  assert.equal(app.level, 'application');
  assert.equal(app.label, '申请单 A1');
  assert.equal(app.count, 2);
  assert.equal(app.invoiceAmount, 300);
  assert.equal(app.selfPaid, 300);
  assert.equal(app.reimbursementAmount, 180);
  assert.deepEqual(app.children.map(n => n.label), ['张三', '张三']);
  assert.deepEqual(app.children.map(n => n.record.invoiceNo), ['N2', 'N1']);
  assert.deepEqual(app.children.map(n => n.level), ['detail', 'detail']);
  assert.equal(app.children[0].count, 1);

  // 2025 年度层汇总
  assert.equal(tree[1].count, 1);
  assert.equal(tree[1].invoiceAmount, 50);
  assert.equal(tree[1].reimbursementAmount, 30);
});

test('buildApprovalTree 金额累加按分取整，避免浮点误差', () => {
  const rows = [
    detail({ detailId: 1, totalAmount: 0.1, selfPaid: 0.1, reimbursementAmount: 0.1 }),
    detail({ detailId: 2, totalAmount: 0.2, selfPaid: 0.2, reimbursementAmount: 0.2 })
  ];
  const tree = buildApprovalTree(rows);
  assert.equal(tree[0].invoiceAmount, 0.3);
  assert.equal(tree[0].selfPaid, 0.3);
  assert.equal(tree[0].reimbursementAmount, 0.3);
});

test('空列表与无效明细容错', () => {
  assert.deepEqual(buildApprovalTree([]), []);
  assert.deepEqual(buildApprovalTree(null), []);
  const tree = buildApprovalTree([null, { detailId: null }, { detailId: '' }, detail({ detailId: 9, applyDate: '' })]);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].children[0].label, '未知报销日期');
  const leaf = tree[0].children[0].children[0].children[0].children[0];
  assert.equal(leaf.level, 'detail');
  assert.equal(leaf.detailId, 9);
  assert.deepEqual(leaf.leafIds, [9]);
});

test('collectGroupKeys 与 collectLeafIds', () => {
  const tree = buildApprovalTree(items);
  const keys = collectGroupKeys(tree);
  assert.ok(keys.includes('year-2026'));
  assert.ok(keys.includes('year-2025'));
  assert.ok(keys.includes('date-2026-12-20'));
  assert.ok(keys.includes('emp-2026-12-20-E001'));
  assert.ok(keys.includes('emp-2026-12-21-E002'));
  assert.ok(keys.includes('app-1'));
  assert.ok(!keys.some(k => k.startsWith('detail-')));
  assert.equal(new Set(keys).size, keys.length);

  // 默认在员工层折叠：仅展开年度与日期层
  const collapsed = collectGroupKeys(tree, 'employee');
  assert.ok(collapsed.includes('year-2026'));
  assert.ok(collapsed.includes('date-2026-12-20'));
  assert.ok(!collapsed.some(k => k.startsWith('emp-')));
  assert.ok(!collapsed.some(k => k.startsWith('app-')));

  const ids = collectLeafIds(tree);
  assert.deepEqual(ids.slice().sort(), [1, 2, 3, 4]);
  assert.equal(new Set(ids).size, 4);
});

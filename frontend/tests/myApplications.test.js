import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildApplicationRows, toggleExpandedId } from '../src/utils/applicationRows.js';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'src', 'views', 'MyApplicationsView.vue'), 'utf8');
const serviceSource = readFileSync(join(here, '..', '..', 'backend', 'src', 'services', 'reimbursement.service.js'), 'utf8');

const sampleItems = [
  {
    id: 1, applicationNo: 'BX20260001', yearNo: 2026, applyDate: '2026-11-20', status: 1,
    totalInvoiceAmount: 1000, totalSelfPaid: 800, totalReimburseAmount: 640,
    details: [
      { invoiceName: '张三', invoiceNo: '001', totalAmount: 600, selfPaid: 500, reimbursementAmount: 400, status: 1 },
      { invoiceName: '张小', invoiceNo: '002', totalAmount: 400, selfPaid: 300, reimbursementAmount: 240, status: 1 }
    ]
  },
  {
    id: 2, applicationNo: 'BX20260002', yearNo: 2026, applyDate: '2026-12-20', status: 0,
    totalInvoiceAmount: 300, totalSelfPaid: 200, totalReimburseAmount: 160,
    details: [
      { invoiceName: '李四', invoiceNo: '003', totalAmount: 300, selfPaid: 200, reimbursementAmount: 160, status: 0 }
    ]
  }
];

test('我的申请页表格禁用 Arco 内置分页，避免固定 10 条截断', () => {
  assert.match(source, /<a-table\s+:data="rows"\s+:pagination="false"\s+row-key="key">/);
});

test('每页条数切换由外部分页器驱动，切换后重置为第 1 页并重新加载', () => {
  assert.match(source, /<a-pagination[^>]+:page-size="pageSize"[^>]+show-page-size[^>]+:page-size-options="\[10,20,50,100\]"[^>]+@page-size-change="onPageSizeChange"/);
  assert.match(source, /const onPageSizeChange = \(s\) => \{ pageSize\.value = s; page\.value = 1; load\(\); \};/);
  assert.match(source, /getMyApplications\(\{ page: page\.value, pageSize: pageSize\.value \}\)/);
});

test('默认按申请单折叠：N 张申请单生成 N 行，金额取申请单合计', () => {
  const rows = buildApplicationRows(sampleItems, new Set());
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(r => r.rowType), ['application', 'application']);
  assert.equal(rows[0].applicationNo, 'BX20260001');
  assert.equal(rows[0].detailCount, 2);
  assert.equal(rows[0].totalAmount, 1000);
  assert.equal(rows[0].selfPaid, 800);
  assert.equal(rows[0].reimbursementAmount, 640);
  assert.equal(rows[0].expanded, false);
});

test('展开单张申请单时，明细行紧随该单据行且不跨页撕裂', () => {
  const expanded = toggleExpandedId(new Set(), 1);
  assert.deepEqual([...expanded], [1]);
  const rows = buildApplicationRows(sampleItems, expanded);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map(r => r.rowType), ['application', 'detail', 'detail', 'application']);
  assert.equal(rows[1].invoiceNo, '001');
  assert.equal(rows[2].reimbursementAmount, 240);
  assert.equal(rows[3].applicationNo, 'BX20260002');
  // 展开另一张单据时，明细同样紧随其后
  const rows2 = buildApplicationRows(sampleItems, toggleExpandedId(expanded, 2));
  assert.deepEqual(rows2.map(r => r.rowType), ['application', 'detail', 'detail', 'application', 'detail']);
  assert.equal(rows2[4].invoiceNo, '003');
  // 再次切换即收起
  assert.equal(toggleExpandedId(expanded, 1).size, 0);
});

test('无明细的申请单兜底一条空明细行，不报错', () => {
  const rows = buildApplicationRows([{ id: 9, applicationNo: 'BX9', details: [] }], new Set([9]));
  assert.equal(rows.length, 2);
  assert.equal(rows[1].rowType, 'detail');
});

test('我的申请页展示按报销日期小计，金额按全量日期分组统计', () => {
  assert.match(source, /<div v-if="dateTotals\.length"[^>]*>\s*<div[^>]*>按报销日期小计<\/div>/);
  assert.match(source, /v-for="t in dateTotals"[^>]*>\{\{ formatDate\(t\.applyDate\) \}\}：共 \{\{ t\.count \}\} 单，小计 ￥\{\{ t\.amount\.toFixed\(2\) \}\}/);
  assert.match(source, /dateTotals\.value = r\.data\.dateTotals \|\| \[\];/);
  assert.match(serviceSource, /to_char\(ra\.apply_date,'YYYY-MM-DD'\) AS apply_date/);
  assert.match(serviceSource, /dateTotals:\s*dateTotals\.rows\.map/);
});

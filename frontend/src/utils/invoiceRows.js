// 报销申请页发票行工具：解析结果始终落在表格最上面一行。
// 规则：
//  - 顶部行是完全空白的新增行/占位行 → 复用该行填入解析结果；
//  - 顶部行已有内容（连续扫码、连续上传、连续粘贴）→ 在顶部插入新行并填入，
//    之前的行依次下移，新解析的发票始终显示在第一行。
import { createUuid } from './uuid.js';

export function createInvoiceRow() {
  return {
    key: createUuid(),
    invoiceName: '',
    invoiceNo: '',
    invoiceDate: '',
    cashPaid: 0,
    selfPaid: 0,
    typeId: null
  };
}

export function isBlankInvoiceRow(row) {
  if (!row) return false;
  return !String(row.invoiceName ?? '').trim()
    && !String(row.invoiceNo ?? '').trim()
    && !row.invoiceDate
    && !Number(row.cashPaid || 0)
    && !Number(row.selfPaid || 0);
}

export function applyParsedToInvoiceRow(row, parsed) {
  const d = parsed || {};
  if (d.invoiceNo) row.invoiceNo = d.invoiceNo;
  if (d.invoiceDate) row.invoiceDate = d.invoiceDate;
  if (d.payerName) row.invoiceName = d.payerName;
  const sp = Number(d.selfPaid);
  const ta = Number(d.totalAmount);
  if (Number.isFinite(sp) && sp > 0) {
    row.cashPaid = sp;
    row.selfPaid = sp;
  } else if (Number.isFinite(ta) && ta > 0) {
    row.cashPaid = ta;
  }
  return row;
}

// rows 为响应式数组（或普通数组）；返回被填入解析结果的行
// createRow 可在外部注入以复用页面统一的建行逻辑（如 UUID 降级工具）
export function insertParsedRow(rows, parsed, createRow = createInvoiceRow) {
  let target = rows[0];
  if (!target || !isBlankInvoiceRow(target)) {
    target = createRow();
    rows.unshift(target);
  }
  applyParsedToInvoiceRow(target, parsed);
  return target;
}

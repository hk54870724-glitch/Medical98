// 报销申请额度测算：申请条件填写完整（含报销类型与报销比例）且预计报销超过可用额度时，
// 计算“最后一张（最新录入，表格第 1 行）”在可用额度内允许的最大个人自付金额建议。
function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function isInvoiceRowComplete(row, getRate) {
  if (!row) return false;
  if (!String(row.invoiceName ?? '').trim()) return false;
  if (!String(row.invoiceNo ?? '').trim()) return false;
  if (!row.invoiceDate) return false;
  if (!(Number(row.selfPaid) > 0)) return false;
  if (!row.typeId) return false;
  const rate = Number(getRate(row.typeId) || 0);
  return Number.isFinite(rate) && rate > 0;
}

export function computeQuotaAdvice({ rows = [], availableAmount = 0, getRate = () => 0 }) {
  if (!rows.length) return null;
  if (rows.some(row => !isInvoiceRowComplete(row, getRate))) return null;

  const total = round2(rows.reduce((sum, row) => {
    const rate = Number(getRate(row.typeId) || 0);
    return sum + Number(row.selfPaid || 0) * rate;
  }, 0));
  const available = Math.max(0, round2(Number(availableAmount) || 0));
  if (total <= available + 1e-9) return null;

  // 表格按“最新录入在最上方”展示，第 1 行为最后录入的一张发票
  const last = rows[0];
  const others = rows.slice(1);
  const otherAmount = round2(others.reduce((sum, row) => {
    const rate = Number(getRate(row.typeId) || 0);
    return sum + Number(row.selfPaid || 0) * rate;
  }, 0));
  const rate = Number(getRate(last.typeId) || 0);
  const remaining = round2(available - otherAmount);
  let maxSelfPaid = 0;
  if (remaining > 0 && rate > 0) {
    // 向下取整到分，确保按该自付金额计算的报销不超过剩余可用额度
    maxSelfPaid = Math.floor((remaining / rate) * 100 + 1e-9) / 100;
  }
  const currentSelfPaid = Number(last.selfPaid || 0);
  return {
    total,
    available,
    overAmount: round2(total - available),
    lastKey: last.key,
    lastInvoiceNo: last.invoiceNo || '',
    rate,
    otherAmount,
    remaining,
    maxSelfPaid,
    canFill: maxSelfPaid > 0 && maxSelfPaid < currentSelfPaid
  };
}

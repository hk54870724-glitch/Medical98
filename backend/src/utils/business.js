import { AppError } from './http.js';

export function parseYmd(value, field = '日期') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError('INVALID_DATE', `${field}格式必须为YYYY-MM-DD`, 422);
  }
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new AppError('INVALID_DATE', `${field}不是有效日期`, 422);
  }
  return value;
}

export function money(value, field = '金额') {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new AppError('INVALID_AMOUNT', `${field}必须为不小于0的数字`, 422);
  return Math.round(n * 100) / 100;
}

export function calcReimbursementAmount(selfPaid, rate) {
  return Math.round(Number(selfPaid) * Number(rate) * 100) / 100;
}

export function validateSelfPaidAgainstTotal(selfPaid, totalAmount, field = '个人自付') {
  if (Number(selfPaid) > Number(totalAmount)) {
    throw new AppError('SELF_PAID_EXCEEDS_TOTAL', `${field}不能大于发票总金额`, 422);
  }
}

export function isWithinDateRange(date, start, end) {
  const d = new Date(date);
  const s = new Date(start);
  const e = new Date(end);
  // 避免 Invalid Date 导致比较失败
  if (isNaN(d.getTime()) || isNaN(s.getTime()) || isNaN(e.getTime())) {
    throw new Error('Invalid date format');
  }
  return d >= s && d <= e;
}

export function childYearAllowed(employeeGender, yearNo, oddRule = 'ODD', evenRule = 'EVEN') {
  const isOdd = yearNo % 2 === 1;
  const rule = employeeGender === 'M' ? oddRule : evenRule;
  return rule === 'ODD' ? isOdd : !isOdd;
}

// 子女是否可用于某张发票：启用子女正常可用；已设置停用起始日期的子女，
// 停用起始日期之前（严格早于）的发票仍可申请，起始日期当天及之后不可申请。
export function childUsableForInvoice(child, invoiceDate) {
  if (!child) return false;
  if (child.enabled === true) return true;
  const disabledDate = String(child.disabled_date ?? child.disabledDate ?? '').trim();
  const date = String(invoiceDate ?? '').trim();
  if (!disabledDate || !date) return false;
  return date < disabledDate;
}

// 子女状态：ACTIVE=正常；PENDING_DISABLE=待停用（停用起始日期尚未到达）；DISABLED=停用
export function childDisableStatus(child, today) {
  if (child?.enabled === true) return 'ACTIVE';
  const disabledDate = String(child?.disabled_date ?? child?.disabledDate ?? '').trim();
  if (!disabledDate) return 'DISABLED';
  const current = String(today ?? '').trim();
  return current && current < disabledDate ? 'PENDING_DISABLE' : 'DISABLED';
}

// 审批角色（HR/FINANCE/ADMIN）可代任意启用员工提交报销申请
export function canSubmitForOthers(roleCode) {
  return ['HR', 'FINANCE', 'ADMIN'].includes(roleCode);
}

// 对比审批修正前后的字段，仅返回发生变化的字段，用于修正留痕
export function diffFields(before, after) {
  const fields = [];
  const beforeData = {};
  const afterData = {};
  for (const key of Object.keys(after)) {
    const next = after[key];
    if (next === undefined) continue;
    const prev = before[key];
    const same = (typeof prev === 'number' || typeof next === 'number')
      ? Number(prev) === Number(next)
      : String(prev ?? '') === String(next ?? '');
    if (same) continue;
    fields.push(key);
    beforeData[key] = prev ?? null;
    afterData[key] = next;
  }
  return { fields, beforeData, afterData };
}

export function applicationStatus(detailStatuses) {
  if (detailStatuses.some(s => Number(s) === 0)) return 0;
  if (detailStatuses.some(s => Number(s) === 1)) return 1;
  return 2;
}

export function classifyBeneficiary({ employee, invoiceName, child }) {
  if (employee.employment_status === 'RETIRED') {
    return { beneficiaryType: 'RETIREE', childId: null };
  }
  if (invoiceName === employee.name) {
    return { beneficiaryType: 'EMPLOYEE', childId: null };
  }
  if (child) {
    return { beneficiaryType: 'CHILD', childId: child.id };
  }
  throw new AppError('BENEFICIARY_NOT_MATCHED', '发票姓名既不是员工本人，也不是已登记子女', 422);
}

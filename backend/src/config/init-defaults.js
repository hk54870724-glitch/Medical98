// 项目初始化默认值：以现行生产规则为准（年度账套、报销分类、报销类型、系统参数）
// 年度账套 2022-2027：额度统一 10000 元，2026 为默认 ACTIVE 账套，2027 为预置 DRAFT 账套。
export const INITIAL_ANNUAL_LIMIT = 10000;
export const INITIAL_YEAR_START = 2022;
export const INITIAL_YEAR_END = 2027;
export const INITIAL_DEFAULT_YEAR = 2026;

export const INITIAL_YEAR_ACCOUNTS = Object.freeze([
  { yearNo: 2022, annualLimit: 10000, invoiceStartDate: '2021-12-31', invoiceEndDate: '2022-12-30', allowBackfill: false, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN', status: 'ACTIVE', isDefault: false, remark: '迁移准备：2022年度账套' },
  { yearNo: 2023, annualLimit: 10000, invoiceStartDate: '2022-12-31', invoiceEndDate: '2023-12-30', allowBackfill: false, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN', status: 'ACTIVE', isDefault: false, remark: '迁移准备：2023年度账套' },
  { yearNo: 2024, annualLimit: 10000, invoiceStartDate: '2023-12-31', invoiceEndDate: '2024-12-30', allowBackfill: false, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN', status: 'ACTIVE', isDefault: false, remark: '迁移准备：2024年度账套' },
  { yearNo: 2025, annualLimit: 10000, invoiceStartDate: '2024-12-31', invoiceEndDate: '2025-12-30', allowBackfill: false, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN', status: 'ACTIVE', isDefault: false, remark: '迁移准备：2025年度账套' },
  { yearNo: 2026, annualLimit: 10000, invoiceStartDate: '2026-01-01', invoiceEndDate: '2026-12-31', allowBackfill: true, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN', status: 'ACTIVE', isDefault: true, remark: '迁移准备：2026年度账套（默认）' },
  { yearNo: 2027, annualLimit: 10000, invoiceStartDate: '2027-01-01', invoiceEndDate: '2027-12-31', allowBackfill: true, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN', status: 'DRAFT', isDefault: false, remark: '从2026年度账套初始化' },
]);

export const INITIAL_CATEGORIES = Object.freeze([
  { code: 'EMPLOYEE', name: '职工医药费', enabled: true, sortNo: 1 },
  { code: 'CHILD', name: '子女医药费', enabled: true, sortNo: 2 },
  { code: 'RETIREE', name: '退休人员医药费', enabled: true, sortNo: 3 },
]);

export const INITIAL_TYPES = Object.freeze([
  { categoryCode: 'EMPLOYEE', code: 'OJ', name: '门诊_江苏医保', reimbursementRate: 0.90, enabled: true, sortNo: 1 },
  { categoryCode: 'CHILD', code: 'OJ', name: '门诊_江苏医保', reimbursementRate: 0.85, enabled: true, sortNo: 1 },
  { categoryCode: 'RETIREE', code: 'OJ', name: '门诊_江苏医保', reimbursementRate: 0.90, enabled: true, sortNo: 1 },
  { categoryCode: 'EMPLOYEE', code: 'IJ', name: '住院_江苏医保', reimbursementRate: 0.90, enabled: true, sortNo: 2 },
  { categoryCode: 'CHILD', code: 'IJ', name: '住院_江苏医保', reimbursementRate: 0.95, enabled: true, sortNo: 2 },
  { categoryCode: 'RETIREE', code: 'IJ', name: '住院_江苏医保', reimbursementRate: 0.90, enabled: true, sortNo: 2 },
  { categoryCode: 'EMPLOYEE', code: 'TR', name: '出差就诊', reimbursementRate: 1.00, enabled: true, sortNo: 3 },
  { categoryCode: 'EMPLOYEE', code: 'FR', name: '强制住院', reimbursementRate: 1.00, enabled: true, sortNo: 4 },
  { categoryCode: 'EMPLOYEE', code: 'FL', name: '公司认可的全额报销', reimbursementRate: 1.00, enabled: true, sortNo: 5 },
  { categoryCode: 'CHILD', code: 'NB', name: '三月内新生儿', reimbursementRate: 0.85, enabled: true, sortNo: 6 },
  { categoryCode: 'CHILD', code: 'OU', name: '门诊_未参保/外地', reimbursementRate: 0.50, enabled: true, sortNo: 7 },
  { categoryCode: 'CHILD', code: 'IU', name: '住院_未参保/外地', reimbursementRate: 0.45, enabled: true, sortNo: 8 },
]);

export const INITIAL_PARAMETERS = Object.freeze([
  ['employee_name_visible', 'true', 'BOOLEAN', '申请端是否显示员工姓名框'],
  ['children_visible', 'true', 'BOOLEAN', '申请端是否显示登记子女'],
  ['invoice_url_proxy_enabled', 'true', 'BOOLEAN', '是否启用发票 URL 代理'],
  ['ocr_enabled', 'true', 'BOOLEAN', '是否启用 OCR 解析'],
  ['session_timeout_minutes', '120', 'NUMBER', 'Session 会话超时时间（分钟）'],
]);

export function buildInitialYearAccounts() {
  return INITIAL_YEAR_ACCOUNTS.map((account) => ({ ...account }));
}

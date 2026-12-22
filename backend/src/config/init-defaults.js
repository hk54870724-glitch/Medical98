// 项目初始化默认值：报销分类与报销类型不在初始化阶段预置，
// 由本次部署的迁移/维护数据统一维护；年度账套默认维护 2022-2026 年，额度统一 10000 元。
export const INITIAL_ANNUAL_LIMIT = 10000;
export const INITIAL_YEAR_START = 2022;
export const INITIAL_YEAR_END = 2026;
export const INITIAL_DEFAULT_YEAR = 2026;
export const INITIAL_CATEGORIES = Object.freeze([]);
export const INITIAL_TYPES = Object.freeze([]);

export function buildInitialYearAccounts() {
  const accounts = [];
  for (let yearNo = INITIAL_YEAR_START; yearNo <= INITIAL_YEAR_END; yearNo += 1) {
    accounts.push({
      yearNo,
      annualLimit: INITIAL_ANNUAL_LIMIT,
      invoiceStartDate: `${yearNo}-01-01`,
      invoiceEndDate: `${yearNo}-12-31`,
      allowBackfill: true,
      maleChildYearRule: 'ODD',
      femaleChildYearRule: 'EVEN',
      status: 'ACTIVE',
      isDefault: yearNo === INITIAL_DEFAULT_YEAR
    });
  }
  return accounts;
}

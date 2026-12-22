import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_ANNUAL_LIMIT,
  INITIAL_CATEGORIES,
  INITIAL_DEFAULT_YEAR,
  INITIAL_TYPES,
  INITIAL_YEAR_END,
  INITIAL_YEAR_START,
  buildInitialYearAccounts
} from '../src/config/init-defaults.js';

test('项目初始化不预置报销分类与报销类型', () => {
  assert.equal(INITIAL_CATEGORIES.length, 0);
  assert.equal(INITIAL_TYPES.length, 0);
});

test('项目初始化年度账套为 2022-2026 年且额度统一为 10000 元', () => {
  assert.equal(INITIAL_YEAR_START, 2022);
  assert.equal(INITIAL_YEAR_END, 2026);
  assert.equal(INITIAL_ANNUAL_LIMIT, 10000);

  const accounts = buildInitialYearAccounts();
  assert.deepEqual(accounts.map(a => a.yearNo), [2022, 2023, 2024, 2025, 2026]);
  for (const account of accounts) {
    assert.equal(account.annualLimit, 10000);
    assert.equal(account.invoiceStartDate, `${account.yearNo}-01-01`);
    assert.equal(account.invoiceEndDate, `${account.yearNo}-12-31`);
    assert.equal(account.status, 'ACTIVE');
    assert.equal(account.allowBackfill, true);
    assert.equal(account.isDefault, account.yearNo === INITIAL_DEFAULT_YEAR);
  }
  assert.equal(INITIAL_DEFAULT_YEAR, 2026);
  assert.deepEqual(accounts.filter(a => a.isDefault).map(a => a.yearNo), [2026]);
});

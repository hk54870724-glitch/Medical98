import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_ANNUAL_LIMIT,
  INITIAL_CATEGORIES,
  INITIAL_DEFAULT_YEAR,
  INITIAL_PARAMETERS,
  INITIAL_TYPES,
  INITIAL_YEAR_ACCOUNTS,
  INITIAL_YEAR_END,
  INITIAL_YEAR_START,
  buildInitialYearAccounts
} from '../src/config/init-defaults.js';

test('项目初始化预置现行报销分类与报销类型', () => {
  assert.deepEqual(INITIAL_CATEGORIES.map(c => c.code), ['EMPLOYEE', 'CHILD', 'RETIREE']);
  assert.equal(INITIAL_TYPES.length, 12);
  const byKey = new Map(INITIAL_TYPES.map(t => [`${t.categoryCode}|${t.code}`, t.reimbursementRate]));
  assert.equal(byKey.get('EMPLOYEE|OJ'), 0.90);
  assert.equal(byKey.get('CHILD|OJ'), 0.85);
  assert.equal(byKey.get('RETIREE|OJ'), 0.90);
  assert.equal(byKey.get('EMPLOYEE|IJ'), 0.90);
  assert.equal(byKey.get('CHILD|IJ'), 0.95);
  assert.equal(byKey.get('RETIREE|IJ'), 0.90);
  assert.equal(byKey.get('EMPLOYEE|FL'), 1.00);
  assert.equal(byKey.get('CHILD|NB'), 0.85);
  assert.equal(byKey.get('CHILD|OU'), 0.50);
  assert.equal(byKey.get('CHILD|IU'), 0.45);
});

test('项目初始化年度账套为 2022-2027 年且按现行规则设置', () => {
  assert.equal(INITIAL_YEAR_START, 2022);
  assert.equal(INITIAL_YEAR_END, 2027);
  assert.equal(INITIAL_ANNUAL_LIMIT, 10000);
  assert.equal(INITIAL_DEFAULT_YEAR, 2026);

  const accounts = buildInitialYearAccounts();
  assert.deepEqual(accounts.map(a => a.yearNo), [2022, 2023, 2024, 2025, 2026, 2027]);
  assert.deepEqual(accounts, INITIAL_YEAR_ACCOUNTS.map(a => ({ ...a })));
  for (const account of accounts) {
    assert.equal(account.annualLimit, 10000);
    assert.equal(account.maleChildYearRule, 'ODD');
    assert.equal(account.femaleChildYearRule, 'EVEN');
    assert.equal(account.isDefault, account.yearNo === INITIAL_DEFAULT_YEAR);
  }
  assert.deepEqual(accounts.slice(0, 4).map(a => [a.invoiceStartDate, a.invoiceEndDate, a.allowBackfill, a.status]), [
    ['2021-12-31', '2022-12-30', false, 'ACTIVE'],
    ['2022-12-31', '2023-12-30', false, 'ACTIVE'],
    ['2023-12-31', '2024-12-30', false, 'ACTIVE'],
    ['2024-12-31', '2025-12-30', false, 'ACTIVE'],
  ]);
  assert.deepEqual(accounts.slice(4).map(a => [a.invoiceStartDate, a.invoiceEndDate, a.allowBackfill, a.status]), [
    ['2026-01-01', '2026-12-31', true, 'ACTIVE'],
    ['2027-01-01', '2027-12-31', true, 'DRAFT'],
  ]);
  assert.deepEqual(accounts.filter(a => a.isDefault).map(a => a.yearNo), [2026]);
});

test('项目初始化系统参数为现行 5 项', () => {
  assert.deepEqual(INITIAL_PARAMETERS.map(p => p[0]), [
    'employee_name_visible',
    'children_visible',
    'invoice_url_proxy_enabled',
    'ocr_enabled',
    'session_timeout_minutes',
  ]);
});

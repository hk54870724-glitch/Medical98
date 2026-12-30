import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatDateTime, defaultApplyDate } from '../src/utils/date.js';

test('formatDate 统一输出 YYYY-MM-DD', () => {
  assert.equal(formatDate('2021-12-31'), '2021-12-31');
  assert.equal(formatDate(' 2026-01-05 '), '2026-01-05');
  assert.equal(formatDate(new Date(2021, 11, 31)), '2021-12-31');
  assert.equal(formatDate(null), '-');
  assert.equal(formatDate('', '-'), '-');
  assert.equal(formatDate(null, ''), '');
  assert.equal(formatDate('not-a-date'), 'not-a-date');
});

test('formatDateTime 统一输出 YYYY-MM-DD HH:mm:ss', () => {
  assert.equal(formatDateTime('2026-12-23 10:00:00'), '2026-12-23 10:00:00');
  assert.equal(formatDateTime(new Date(2026, 11, 23, 10, 5, 6)), '2026-12-23 10:05:06');
  assert.equal(formatDateTime(null), '-');
  assert.equal(formatDateTime(''), '-');
});

test('defaultApplyDate 按系统日期与 20 日边界确定默认报销日期', () => {
  assert.equal(defaultApplyDate(new Date(2026, 11, 28)), '2027-01-20'); // 12/28 > 20 → 次年 1/20
  assert.equal(defaultApplyDate(new Date(2026, 11, 20)), '2026-12-20'); // 20 日当天仍为当月 20 日
  assert.equal(defaultApplyDate(new Date(2026, 11, 21)), '2027-01-20'); // 21 日开始跳到下月 20 日
  assert.equal(defaultApplyDate(new Date(2026, 10, 15)), '2026-11-20');
  assert.equal(defaultApplyDate(new Date(2026, 0, 5)), '2026-01-20');
  assert.equal(defaultApplyDate(new Date(2026, 0, 31)), '2026-02-20');
  assert.equal(defaultApplyDate(new Date(2026, 11, 31)), '2027-01-20');
});

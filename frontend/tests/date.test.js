import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, formatDateTime } from '../src/utils/date.js';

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

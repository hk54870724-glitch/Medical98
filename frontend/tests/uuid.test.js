import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createUuid } from '../src/utils/uuid.js';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test('优先使用 crypto.randomUUID', () => {
  const expected = '11111111-2222-4333-8444-555555555555';
  const result = createUuid({ randomUUID: () => expected });
  assert.equal(result, expected);
});

test('缺少 randomUUID 时降级到 getRandomValues，并生成合法 UUID v4', () => {
  const cryptoImpl = {
    getRandomValues: (bytes) => {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = i * 7;
      return bytes;
    }
  };
  const result = createUuid(cryptoImpl);
  assert.match(result, UUID_V4_RE);
  assert.equal(result[14], '4'); // version
  assert.match(result[19], /[89ab]/); // variant
});

test('randomUUID 为 undefined（模拟 HTTP 非安全上下文）时不报错', () => {
  const result = createUuid({ randomUUID: undefined, getRandomValues: (b) => b.fill(0xab) });
  assert.match(result, UUID_V4_RE);
});

test('crypto 完全不可用时降级到 Math.random 且格式合法', () => {
  const cryptoImpl = {};
  const result = createUuid(cryptoImpl);
  assert.match(result, UUID_V4_RE);
});

test('crypto 为 undefined 时不抛出 TypeError', () => {
  const result = createUuid(undefined);
  assert.match(result, UUID_V4_RE);
});

test('降级分支连续生成 2000 个 UUID 全部唯一', () => {
  const cryptoImpl = {};
  const seen = new Set();
  for (let i = 0; i < 2000; i += 1) {
    seen.add(createUuid(cryptoImpl));
  }
  assert.equal(seen.size, 2000);
});

test('getRandomValues 分支连续生成 1000 个 UUID 全部唯一', () => {
  const cryptoImpl = { getRandomValues: (b) => globalThis.crypto.getRandomValues(b) };
  const seen = new Set();
  for (let i = 0; i < 1000; i += 1) {
    seen.add(createUuid(cryptoImpl));
  }
  assert.equal(seen.size, 1000);
});

test('默认参数使用全局 crypto 正常返回 UUID', () => {
  const result = createUuid();
  assert.match(result, UUID_V4_RE);
});

test('ApplyView.vue 不再直接调用 crypto.randomUUID', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(join(here, '..', 'src', 'views', 'ApplyView.vue'), 'utf8');
  assert.doesNotMatch(source, /crypto\.randomUUID\s*\(/);
  assert.match(source, /import \{ createUuid \} from '\.\.\/utils\/uuid'/);
  assert.match(source, /key:\s*createUuid\(\)/);
});

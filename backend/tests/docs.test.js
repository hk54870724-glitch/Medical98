// 文档一致性守护测试：
// 1) 交付文档（docs/）齐全，索引中的相对链接全部指向真实文件；
// 2) deployment/ 文档内的相对链接全部有效；
// 3) 文档中不残留已被代码淘汰的过期表述；
// 4) 部署手册记录的默认账号密码与 backend/.env.example 一致。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const DOCS = path.join(ROOT, 'docs');
const DEPLOY = path.join(ROOT, 'deployment');

const DELIVERABLES = [
  'README.md',
  '系统需求说明书.md',
  '系统设计说明书.md',
  '数据库设计说明书.md',
  '接口文档.md',
  '部署安装手册.md',
  '用户操作手册.md',
  '测试报告.md'
];

const mdLinks = (file) => {
  const txt = fs.readFileSync(file, 'utf8');
  return [...txt.matchAll(/\]\(([^)\s]+?\.md)(?:#[^)]*)?\)/g)]
    .map(m => m[1])
    .filter(l => !/^https?:/i.test(l));
};

test('交付文档齐全且索引链接全部有效', () => {
  for (const name of DELIVERABLES) {
    assert.ok(fs.existsSync(path.join(DOCS, name)), `缺少交付文档：docs/${name}`);
  }
  for (const link of mdLinks(path.join(DOCS, 'README.md'))) {
    assert.ok(fs.existsSync(path.resolve(DOCS, link)), `docs/README.md 链接失效：${link}`);
  }
});

test('docs 与 deployment 内所有相对 .md 链接均指向存在的文件', () => {
  for (const dir of [DOCS, DEPLOY]) {
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.md')) continue;
      const file = path.join(dir, name);
      for (const link of mdLinks(file)) {
        assert.ok(fs.existsSync(path.resolve(path.dirname(file), link)), `${path.relative(ROOT, file)} 链接失效：${link}`);
      }
    }
  }
});

test('文档不残留已淘汰的过期表述', () => {
  const stale = [
    'account_batch/',
    'AdminEmployeesView',
    'AdminUsersView',
    'only=employees,children,users',
    '2022—2026',
    '2022-2026 年度'
  ];
  const files = [
    path.join(ROOT, 'README.md'),
    path.join(ROOT, 'backend', 'README.md'),
    ...fs.readdirSync(DOCS).filter(f => f.endsWith('.md')).map(f => path.join(DOCS, f)),
    ...fs.readdirSync(DEPLOY).filter(f => f.endsWith('.md')).map(f => path.join(DEPLOY, f))
  ];
  for (const file of files) {
    const txt = fs.readFileSync(file, 'utf8');
    for (const s of stale) {
      assert.ok(!txt.includes(s), `${path.relative(ROOT, file)} 仍包含过期表述：${s}`);
    }
  }
});

test('部署手册中的默认账号密码与 .env.example 保持一致', () => {
  const envTxt = fs.readFileSync(path.join(ROOT, 'backend', '.env.example'), 'utf8');
  const valueOf = (key) => (envTxt.match(new RegExp(`^${key}=(.*)$`, 'm')) || [])[1]?.trim();
  const manual = fs.readFileSync(path.join(DOCS, '部署安装手册.md'), 'utf8');
  for (const key of ['DEFAULT_ADMIN_PASSWORD', 'DEFAULT_FINANCE_PASSWORD', 'DEFAULT_EMPLOYEE_PASSWORD']) {
    const expected = valueOf(key);
    assert.ok(expected, `.env.example 缺少 ${key}`);
    assert.ok(manual.includes('`' + expected + '`'), `部署安装手册未记录 ${key} 的默认值 ${expected}`);
  }
});

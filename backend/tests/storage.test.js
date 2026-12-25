import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  BACKEND_ROOT,
  DEFAULT_STORAGE_ROOT,
  PROJECT_ROOT,
  localDateStamp,
  resolveStorageRoot,
  resolveStoredPath
} from '../src/utils/storage.js';

test('存储根目录基准：项目主目录 = backend 的上一级，默认目录为主目录/files', () => {
  assert.equal(path.basename(BACKEND_ROOT), 'backend');
  assert.equal(PROJECT_ROOT, path.dirname(BACKEND_ROOT));
  assert.equal(DEFAULT_STORAGE_ROOT, path.join(PROJECT_ROOT, 'files'));
});

test('未配置或配置为 . / ./ 时统一归到主目录/files，不再落到主目录根下', () => {
  for (const raw of ['', '   ', '.', './', './.', '.\\', ' . ']) {
    assert.equal(resolveStorageRoot(raw), DEFAULT_STORAGE_ROOT, `raw=${JSON.stringify(raw)}`);
  }
  // 不传参时读取环境变量 FILE_STORAGE_ROOT；环境变量为空或未配置时同样落到主目录/files
  const prev = process.env.FILE_STORAGE_ROOT;
  try {
    process.env.FILE_STORAGE_ROOT = '';
    assert.equal(resolveStorageRoot(), DEFAULT_STORAGE_ROOT);
    delete process.env.FILE_STORAGE_ROOT;
    assert.equal(resolveStorageRoot(), DEFAULT_STORAGE_ROOT);
    process.env.FILE_STORAGE_ROOT = '.';
    assert.equal(resolveStorageRoot(), DEFAULT_STORAGE_ROOT);
  } finally {
    if (prev === undefined) delete process.env.FILE_STORAGE_ROOT;
    else process.env.FILE_STORAGE_ROOT = prev;
  }
});

test('相对路径基于项目主目录解析（不受 cwd 影响），绝对路径按原样使用', () => {
  assert.equal(resolveStorageRoot('files'), path.join(PROJECT_ROOT, 'files'));
  assert.equal(resolveStorageRoot('data/invoices'), path.join(PROJECT_ROOT, 'data', 'invoices'));
  assert.equal(resolveStorageRoot('"files"'), path.join(PROJECT_ROOT, 'files'));
  const abs = path.resolve(os.tmpdir(), 'm98-abs-storage');
  assert.equal(resolveStorageRoot(abs), abs);
  assert.equal(resolveStorageRoot(` "${abs}" `), abs);
  // 绝对路径恰好等于项目主目录本身时，也改落到主目录/files，避免日期目录散落在主目录
  assert.equal(resolveStorageRoot(PROJECT_ROOT), DEFAULT_STORAGE_ROOT);
  assert.equal(resolveStorageRoot(`${PROJECT_ROOT}${path.sep}`), DEFAULT_STORAGE_ROOT);
});

test('resolveStoredPath 拼出文件绝对路径，并拒绝越界路径', () => {
  const root = path.join('C:', 'Apps', 'Medical', 'files');
  assert.equal(resolveStoredPath('20261225/abc.pdf', root), path.join(root, '20261225', 'abc.pdf'));
  assert.equal(resolveStoredPath('/20261225/abc.pdf', root), path.join(root, '20261225', 'abc.pdf'));
  assert.throws(() => resolveStoredPath('../secret.txt', root), /非法的票据存储路径/);
  assert.throws(() => resolveStoredPath('20261225/../../secret.txt', root), /非法的票据存储路径/);
  assert.throws(() => resolveStoredPath('', root), /非法的票据存储路径/);
});

test('localDateStamp 使用本地时区生成 YYYYMMDD（东八区凌晨不归到前一天）', () => {
  assert.equal(localDateStamp(new Date(2026, 11, 25, 0, 30, 0)), '20261225');
  assert.equal(localDateStamp(new Date(2026, 0, 1, 0, 0, 0)), '20260101');
  assert.equal(localDateStamp(new Date(2026, 11, 31, 23, 59, 59)), '20261231');
  assert.equal(localDateStamp('not-a-date'), '');
});

test('保存上传/下载的票据文件：写入 <根目录>/<本地日期>/<sha256>.<ext>，重复保存幂等', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'm98-storage-'));
  const prev = process.env.FILE_STORAGE_ROOT;
  process.env.FILE_STORAGE_ROOT = tmp;
  try {
    const { saveUploadedFile } = await import('../src/services/parser.service.js');
    const buffer = Buffer.from('%PDF-1.4 storage test');
    const file = { buffer, originalname: 'invoice.pdf', mimetype: 'application/pdf', size: buffer.length };
    const saved = await saveUploadedFile(file);
    const stamp = localDateStamp();
    assert.equal(saved.relativePath, path.join(stamp, `${saved.sha256}.pdf`));
    const full = path.join(tmp, stamp, `${saved.sha256}.pdf`);
    assert.equal((await fs.readFile(full)).toString(), buffer.toString());
    // 保存位置必须位于配置的存储根目录下，而不是项目主目录或进程 cwd
    assert.equal(path.dirname(path.dirname(full)), tmp);
    // 同内容重复保存保持幂等（不报错、路径一致）
    const again = await saveUploadedFile(file);
    assert.equal(again.relativePath, saved.relativePath);
  } finally {
    if (prev === undefined) delete process.env.FILE_STORAGE_ROOT;
    else process.env.FILE_STORAGE_ROOT = prev;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

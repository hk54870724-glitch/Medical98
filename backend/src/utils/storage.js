import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 路径基准：backend/src/utils/storage.js → backend/src/utils → backend → 项目主目录
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
/** backend 根目录（部署时为 <主目录>/backend，与启动时的 cwd 无关） */
export const BACKEND_ROOT = path.resolve(moduleDir, '..', '..');
/** 项目主目录（包含 backend、frontend 的那一级） */
export const PROJECT_ROOT = path.resolve(BACKEND_ROOT, '..');
export const DEFAULT_STORAGE_DIR_NAME = 'files';
/** 默认存储根目录：<项目主目录>/files */
export const DEFAULT_STORAGE_ROOT = path.join(PROJECT_ROOT, DEFAULT_STORAGE_DIR_NAME);

function stripQuotes(value) {
  let v = String(value ?? '').trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

/**
 * 解析票据文件存储根目录。
 * - 未配置，或配置为 `.` / `./`（旧配置容易把日期目录落在主目录根下）：统一使用 <项目主目录>/files；
 * - 相对路径：相对项目主目录解析（不再受 Node 进程 cwd 影响）；
 * - 绝对路径（如 D:/MedicalReimbursement）：按原样使用。
 */
export function resolveStorageRoot(raw = process.env.FILE_STORAGE_ROOT) {
  const value = stripQuotes(raw);
  if (!value) return DEFAULT_STORAGE_ROOT;
  const projectRoot = path.resolve(PROJECT_ROOT);
  // 绝对路径若恰好指向项目主目录本身（如旧配置 C:\Apps\Medical），同样改落到主目录/files
  if (path.isAbsolute(value)) {
    const resolved = path.resolve(value);
    return resolved === projectRoot ? DEFAULT_STORAGE_ROOT : resolved;
  }
  const resolved = path.resolve(projectRoot, value);
  // . / ./ / ./. 等解析后恰好是主目录本身：统一改用主目录下的 files，避免日期目录散落在主目录根下
  return resolved === projectRoot ? DEFAULT_STORAGE_ROOT : resolved;
}

/** 按存储根目录拼出票据文件绝对路径，并拒绝越界路径（.. 穿越）。 */
export function resolveStoredPath(relativePath, root = resolveStorageRoot()) {
  const base = path.resolve(root);
  const rel = String(relativePath ?? '').replace(/^[\\/]+/, '');
  const full = path.resolve(base, rel);
  const back = path.relative(base, full);
  if (!back || back.startsWith('..') || path.isAbsolute(back)) {
    throw new Error(`非法的票据存储路径：${relativePath}`);
  }
  return full;
}

/** 本地日期戳 YYYYMMDD（按服务器本地时区，避免 UTC 跨日：东八区 0~8 点不再归到前一天）。 */
export function localDateStamp(value = new Date()) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

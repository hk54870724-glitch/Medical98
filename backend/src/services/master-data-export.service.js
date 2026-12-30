import ExcelJS from 'exceljs';
import { query } from '../db/pool.js';
import { AppError } from '../utils/http.js';
import { toYmd } from '../utils/xlsx.js';

// 统一账户模型主数据导出：与导入器（scripts/import-master-data.js + master-data-import.service.js）
// 使用完全一致的 Sheet 名、表头与枚举值，导出的文件可直接再次导入。
//
//   Sheet「员工账号」 → accounts：工号、姓名、性别、部门、员工属性、入职日期、离职日期、状态、
//                                 用户名、角色、初始密码(留空)、启用
//   Sheet「子女」     → children：工号、子女姓名、性别、出生日期、子女报销失效日、启用
//
// 日期一律写成 YYYY-MM-DD 文本，所有单元格按文本格式保存，避免 Excel 转换工号前导 0/日期。

export const MASTER_SHEETS = {
  accounts: {
    name: '员工账号',
    headers: ['工号', '姓名', '性别', '部门', '员工属性', '入职日期', '离职日期', '状态', '用户名', '角色', '初始密码', '启用'],
    widths: [14, 12, 8, 18, 12, 13, 13, 10, 16, 12, 14, 8]
  },
  children: {
    name: '子女',
    headers: ['工号', '子女姓名', '性别', '出生日期', '子女报销失效日', '启用'],
    widths: [14, 12, 8, 13, 16, 8]
  }
};

export const SHEET_KEYS = Object.keys(MASTER_SHEETS);

const GENDER_LABELS = { M: '男', F: '女' };
const STATUS_LABELS = { ACTIVE: '在职', RESIGNED: '离职', RETIRED: '退休' };
const CATEGORY_LABELS = { MANAGEMENT: '管理', DIRECT: '直接员工', INDIRECT: '间接员工' };
const ROLE_LABELS = { EMPLOYEE: 'EMPLOYEE', HR: 'HR', FINANCE: 'FINANCE', ADMIN: 'ADMIN' };

const yesNo = value => (value ? '是' : '否');
const text = value => (value === null || value === undefined ? '' : String(value));
const ymdText = value => (value === null || value === undefined || value === '' ? '' : toYmd(value) || '');

// 账号行：员工资料 + 登录账号合并输出，密码列始终留空（绝不导出密码哈希）
export function mapAccountRow(row) {
  return [
    text(row.employee_no),
    text(row.name),
    GENDER_LABELS[row.gender] ?? '',
    text(row.department),
    CATEGORY_LABELS[row.employee_category] ?? text(row.employee_category),
    ymdText(row.hire_date),
    ymdText(row.leave_date),
    STATUS_LABELS[row.employment_status] ?? text(row.employment_status),
    text(row.username),
    ROLE_LABELS[row.role_code] ?? text(row.role_code) ?? 'EMPLOYEE',
    '',
    yesNo(row.enabled)
  ];
}

// 子女行：填了失效日即视为停用（与导入器口径一致），启用且无失效日才写“是”
export function mapChildRow(row) {
  const disabledDate = ymdText(row.disabled_date);
  return [
    text(row.employee_no),
    text(row.child_name),
    GENDER_LABELS[row.gender] ?? '',
    ymdText(row.birth_date),
    disabledDate,
    yesNo(Boolean(row.enabled) && !disabledDate)
  ];
}

export function normalizeInclude(include) {
  const keys = include === undefined || include === null || include.length === 0 ? SHEET_KEYS : [...new Set(include)];
  const invalid = keys.filter(k => !SHEET_KEYS.includes(k));
  if (invalid.length) {
    throw new AppError('INVALID_EXPORT_SHEETS', `无效的导出范围：${invalid.join('、')}（可选 ${SHEET_KEYS.join('/')}）`, 422);
  }
  return keys;
}

function addSheet(wb, key, rows, mapper) {
  const spec = MASTER_SHEETS[key];
  const ws = wb.addWorksheet(spec.name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(spec.headers);
  ws.getRow(1).font = { bold: true };
  for (const row of rows) ws.addRow(mapper(row));
  ws.columns.forEach((col, i) => { col.width = spec.widths[i] ?? 14; });
  ws.eachRow(row => row.eachCell(cell => { cell.numFmt = '@'; }));
  return ws;
}

export function buildMasterDataWorkbook({ accounts = [], children = [], include } = {}) {
  const keys = normalizeInclude(include);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Medical98';
  wb.created = new Date();
  if (keys.includes('accounts')) addSheet(wb, 'accounts', accounts, mapAccountRow);
  if (keys.includes('children')) addSheet(wb, 'children', children, mapChildRow);
  return wb;
}

export async function buildMasterDataBuffer(data) {
  const wb = buildMasterDataWorkbook(data);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// 查询导出数据。统一账号表所有记录（含退休/离职/停用）均可导出；enabledOnly=true 时仅导出启用账号及其子女。
export async function fetchMasterData({ include, enabledOnly = false } = {}) {
  const keys = normalizeInclude(include);
  const data = { accounts: [], children: [] };

  if (keys.includes('accounts')) {
    const r = await query(
      `SELECT employee_no, name, gender, department, employee_category, hire_date, leave_date,
              employment_status, enabled, username, role_code
       FROM accounts
       ${enabledOnly ? 'WHERE enabled = true' : ''}
       ORDER BY employee_no`
    );
    data.accounts = r.rows;
  }

  if (keys.includes('children')) {
    const r = await query(
      `SELECT a.employee_no, c.child_name, c.gender, c.birth_date, c.disabled_date, c.enabled
       FROM employee_children c
       JOIN accounts a ON a.id = c.employee_id
       ${enabledOnly ? 'WHERE a.enabled = true' : ''}
       ORDER BY a.employee_no, c.birth_date NULLS FIRST, c.id`
    );
    data.children = r.rows;
  }

  return data;
}

function localStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export async function exportMasterData({ include, enabledOnly = false, now = new Date() } = {}) {
  const keys = normalizeInclude(include);
  const data = await fetchMasterData({ include: keys, enabledOnly });
  const buffer = await buildMasterDataBuffer({ ...data, include: keys });
  return {
    buffer,
    filename: `master-data-${localStamp(now)}.xlsx`,
    counts: {
      accounts: data.accounts.length,
      children: data.children.length
    },
    sheets: keys
  };
}

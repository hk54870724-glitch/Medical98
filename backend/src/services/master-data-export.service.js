import ExcelJS from 'exceljs';
import { query } from '../db/pool.js';
import { AppError } from '../utils/http.js';
import { toYmd } from '../utils/xlsx.js';

// 主数据 Excel 导出：严格按导入器（scripts/import-master-data.js + master-data-import.service.js）的格式生成，
// Sheet 名、表头、枚举值都必须能被导入器自动识别，导出的文件可直接用于 --inspect 或再次导入。
//
// 对应关系（逆向自 COLUMN_ALIASES / SHEET_KEYWORDS / normalize*）：
//   Sheet「员工」     → employees：工号、姓名、性别(男/女)、部门、入职日期、离职日期、状态(在职/离职/退休)、启用(是/否)
//   Sheet「子女」     → children ：工号、子女姓名、性别(男/女)、出生日期、子女报销失效日、启用(是/否)
//   Sheet「员工账号」 → users    ：用户名、角色、初始密码(留空)、启用(是/否)
//
// 日期一律写成 YYYY-MM-DD 文本（与导入器 normalizeDateValue / Excel 模板一致），不写 Excel 日期序列，
// 避免时区或序列号换算造成跨日；同时单元格设置为文本格式，防止 Excel 自动把工号转成数字丢掉前导 0。

export const MASTER_SHEETS = {
  employees: {
    name: '员工',
    headers: ['工号', '姓名', '性别', '部门', '入职日期', '离职日期', '状态', '启用'],
    widths: [14, 12, 8, 18, 13, 13, 10, 8]
  },
  children: {
    name: '子女',
    headers: ['工号', '子女姓名', '性别', '出生日期', '子女报销失效日', '启用'],
    widths: [14, 12, 8, 13, 16, 8]
  },
  users: {
    name: '员工账号',
    headers: ['用户名', '角色', '初始密码', '启用'],
    widths: [16, 12, 14, 8]
  }
};

export const SHEET_KEYS = Object.keys(MASTER_SHEETS);

const GENDER_LABELS = { M: '男', F: '女' };
const STATUS_LABELS = { ACTIVE: '在职', RESIGNED: '离职', RETIRED: '退休' };

const yesNo = value => (value ? '是' : '否');
const text = value => (value === null || value === undefined ? '' : String(value));
const ymdText = value => (value === null || value === undefined || value === '' ? '' : toYmd(value) || '');

// 员工行：与导入器 readEmployeeRecord 的识别口径一一对应
export function mapEmployeeRow(row) {
  return [
    text(row.employee_no),
    text(row.name),
    GENDER_LABELS[row.gender] ?? '',
    text(row.department),
    ymdText(row.hire_date),
    ymdText(row.leave_date),
    STATUS_LABELS[row.employment_status] ?? text(row.employment_status),
    yesNo(row.enabled)
  ];
}

// 子女行：导入器规定“填了失效日即视为停用”（enabled = disabledDate ? false : 启用列），
// 所以导出时只有“启用且无失效日”才写“是”，保证回导后状态不变。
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

// 账号行：绝不导出密码哈希；“初始密码”留空（回导时已有账号不改密码，新建账号回退到 --password）
export function mapUserRow(row) {
  return [text(row.username), text(row.role_code) || 'EMPLOYEE', '', yesNo(row.enabled)];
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
  // 所有单元格按文本保存：工号前导 0、长数字、日期都不会被 Excel 自动转换
  ws.eachRow(row => row.eachCell(cell => { cell.numFmt = '@'; }));
  return ws;
}

// 纯函数：根据已查询出的行数据构造工作簿（便于单测，不访问数据库）
export function buildMasterDataWorkbook({ employees = [], children = [], users = [], include } = {}) {
  const keys = normalizeInclude(include);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Medical98';
  wb.created = new Date();
  if (keys.includes('employees')) addSheet(wb, 'employees', employees, mapEmployeeRow);
  if (keys.includes('children')) addSheet(wb, 'children', children, mapChildRow);
  if (keys.includes('users')) addSheet(wb, 'users', users, mapUserRow);
  return wb;
}

export async function buildMasterDataBuffer(data) {
  const wb = buildMasterDataWorkbook(data);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// 查询导出数据。enabledOnly=true 时只导出启用员工、其子女，以及绑定到这些员工的账号。
export async function fetchMasterData({ include, enabledOnly = false } = {}) {
  const keys = normalizeInclude(include);
  const data = { employees: [], children: [], users: [] };

  if (keys.includes('employees')) {
    const r = await query(
      `SELECT employee_no, name, gender, department, hire_date, leave_date, employment_status, enabled
       FROM employees
       ${enabledOnly ? 'WHERE enabled = true' : ''}
       ORDER BY employee_no`
    );
    data.employees = r.rows;
  }

  if (keys.includes('children')) {
    const r = await query(
      `SELECT e.employee_no, c.child_name, c.gender, c.birth_date, c.disabled_date, c.enabled
       FROM employee_children c
       JOIN employees e ON e.id = c.employee_id
       ${enabledOnly ? 'WHERE e.enabled = true' : ''}
       ORDER BY e.employee_no, c.birth_date NULLS FIRST, c.id`
    );
    data.children = r.rows;
  }

  if (keys.includes('users')) {
    // 账号只在职员工：导出「员工账号」Sheet 时排除绑定非在职（退休/离职/停用）员工的 EMPLOYEE 账号，
    // 保证导出的文件再导入时不会去创建/启用非在职员工账号；管理类账号（ADMIN/HR/FINANCE）始终保留。
    const r = enabledOnly
      ? await query(
        `SELECT u.username, u.role_code, u.enabled
         FROM users u
         WHERE u.employee_id IN (SELECT id FROM employees WHERE enabled = true AND employment_status = 'ACTIVE')
            OR (u.role_code = 'EMPLOYEE' AND EXISTS (
                  SELECT 1 FROM employees e WHERE e.enabled = true AND e.employment_status = 'ACTIVE' AND e.employee_no = u.username))
         ORDER BY u.username`
      )
      : await query(
        `SELECT u.username, u.role_code, u.enabled
         FROM users u
         WHERE u.role_code <> 'EMPLOYEE'
            OR EXISTS (
              SELECT 1 FROM employees e
              WHERE e.enabled = true AND e.employment_status = 'ACTIVE'
                AND (e.id = u.employee_id OR (u.employee_id IS NULL AND e.employee_no = u.username)))
         ORDER BY u.username`
      );
    data.users = r.rows;
  }

  return data;
}

function localStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// 一步导出：查库 → 生成 xlsx Buffer。供 CLI 与管理端下载接口共用。
export async function exportMasterData({ include, enabledOnly = false, now = new Date() } = {}) {
  const keys = normalizeInclude(include);
  const data = await fetchMasterData({ include: keys, enabledOnly });
  const buffer = await buildMasterDataBuffer({ ...data, include: keys });
  return {
    buffer,
    filename: `master-data-${localStamp(now)}.xlsx`,
    counts: {
      employees: data.employees.length,
      children: data.children.length,
      users: data.users.length
    },
    sheets: keys
  };
}

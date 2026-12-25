import { query, withTransaction } from '../db/pool.js';
import { AppError } from '../utils/http.js';
import { hashPassword, validatePasswordPolicy } from '../utils/password.js';
import { normalizeDateValue, readWorkbook, toYmd } from '../utils/xlsx.js';
import { employmentStatusLabel, isActiveEmployee } from '../utils/account.js';

// ============ 表头别名（中英文/常见导出变体） ============
export const COLUMN_ALIASES = {
  employees: {
    employeeNo: ['工号', '员工工号', '员工编号', '人员编号', '工号代码', '员工号', '员工编码', '编号', 'employeeno', 'employee_no'],
    name: ['职工姓名', '员工姓名', '姓名', '名字', 'name'],
    gender: ['性别', 'gender'],
    department: ['部门', '所属部门', '部门名称', '科室', 'department'],
    hireDate: ['入职日期', '入职时间', '入职', '入公司日', '入公司日期', '到岗日期', 'hiredate', 'hire_date'],
    leaveDate: ['离职日期', '离职时间', '离职', 'leavedate', 'leave_date'],
    employmentStatus: ['状态', '员工状态', '用工状态', '在职状态', 'employmentstatus', 'employment_status'],
    enabled: ['启用', '是否启用', '是否有效', 'enabled']
  },
  children: {
    employeeNo: ['工号', '员工工号', '员工编号', '人员编号', '家长工号', '员工号', '编号', 'employeeno', 'employee_no'],
    childName: ['子女姓名', '子女', '孩子姓名', '姓名', 'childname', 'child_name'],
    gender: ['性别', 'gender'],
    birthDate: ['出生日期', '生日', '出生年月日', '出生年月', 'birthdate', 'birth_date'],
    disabledDate: ['子女报销失效日', '报销失效日', '失效日期', '失效日', '停用日期', 'disableddate', 'disabled_date'],
    enabled: ['启用', '是否启用', 'enabled']
  },
  users: {
    username: ['用户名', '账号', '登录名', '登录账号', '工号', '员工工号', 'username'],
    roleCode: ['角色', '角色编码', '用户角色', 'rolecode', 'role_code', 'role'],
    password: ['初始密码', '密码', 'password'],
    enabled: ['启用', '是否启用', 'enabled']
  }
};

// “员工+子女合并表”：同一行同时含员工字段与子女字段（如花名册），需拆成两张表的数据
COLUMN_ALIASES.roster = {
  ...COLUMN_ALIASES.employees,
  childName: COLUMN_ALIASES.children.childName,
  birthDate: COLUMN_ALIASES.children.birthDate,
  disabledDate: COLUMN_ALIASES.children.disabledDate
};

// 导入模板（--template）结构：Sheet 名、列名与顺序必须与导出格式（master-data-export.service.js 的 MASTER_SHEETS）一致，
// 导出文件因此可直接当作模板使用；表头里的“*”仅提示必填，导入器 normalizeHeader 会自动去掉。
export const TEMPLATE_SHEETS = [
  {
    name: '员工',
    headers: ['工号*', '姓名*', '性别*', '部门', '入职日期*', '离职日期', '状态', '启用'],
    sample: ['5000107', '张三', '男', '品质', '2015-10-21', '', '在职', '是']
  },
  {
    name: '子女',
    headers: ['工号*', '子女姓名*', '性别', '出生日期', '子女报销失效日', '启用'],
    sample: ['5000107', '张小宝', '男', '2018-05-01', '', '是']
  },
  {
    name: '员工账号',
    headers: ['用户名*', '角色', '初始密码', '启用'],
    sample: ['5000107', 'EMPLOYEE', '', '是']
  }
];

// 关键字顺序影响判定优先级：账号/子女关键字更具体，需先于“员工”判定，否则“员工账号”会被误判为员工表
const SHEET_KEYWORDS = {
  users: ['账号', '账户', '用户', '登录', 'account', 'user', 'login'],
  children: ['子女', '孩子', 'child'],
  employees: ['员工', '职工', '人员', '花名册', '主数据', 'employee', 'staff']
};

const ROLE_CODES = ['EMPLOYEE', 'HR', 'FINANCE', 'ADMIN'];
const STATUS_CODES = ['ACTIVE', 'RESIGNED', 'RETIRED'];

function normalizeHeader(text) {
  return String(text ?? '')
    .replace(/[\s\u3000]/g, '')
    .replace(/[*＊]/g, '')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/[:：]/g, '')
    .toLowerCase();
}

function normalizeGender(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const upper = text.toUpperCase();
  if (['男', 'M', 'MALE', '1'].includes(upper) || text === '男') return 'M';
  if (['女', 'F', 'FEMALE', '2'].includes(upper) || text === '女') return 'F';
  return 'INVALID';
}

function normalizeStatus(value) {
  const text = String(value ?? '').trim();
  if (!text) return 'ACTIVE';
  const upper = text.toUpperCase();
  if (STATUS_CODES.includes(upper)) return upper;
  if (['在职', '正常', '在岗', '有效'].includes(text)) return 'ACTIVE';
  if (['离职', '辞职', '已离职', '解除', '解除合同'].includes(text)) return 'RESIGNED';
  if (['退休', '已退休', '退职'].includes(text)) return 'RETIRED';
  return 'INVALID';
}

function normalizeEnabled(value, fallback = true) {
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  const upper = text.toUpperCase();
  if (['是', 'Y', 'YES', 'TRUE', '1', '启用', '有效'].includes(upper)) return true;
  if (['否', 'N', 'NO', 'FALSE', '0', '停用', '无效', '禁用'].includes(upper)) return false;
  return fallback;
}

// ============ Sheet 识别与表头定位 ============
export function detectSheetKind(sheetName, rows) {
  const name = String(sheetName ?? '').toLowerCase();
  for (const kind of Object.keys(SHEET_KEYWORDS)) {
    if (SHEET_KEYWORDS[kind].some(k => name.includes(k))) return kind;
  }
  // Sheet 名无法判断时用表头特征兜底：
  // 含“子女姓名”且同时含员工姓名/部门/入职日期等员工列 → 员工+子女合并表；仅含子女相关列 → 子女表；含“用户名/角色” → 账号表
  const emp = buildColumnMap(rows ?? [], 'employees');
  const child = buildColumnMap(rows ?? [], 'children');
  const user = buildColumnMap(rows ?? [], 'users');
  const childCol = child.columns.childName;
  const nameCol = emp.columns.name;
  if (user.columns.username !== undefined && Object.keys(user.columns).length >= 2) return 'users';
  if (childCol !== undefined && emp.columns.employeeNo !== undefined
    && ((nameCol !== undefined && nameCol !== childCol) || emp.columns.hireDate !== undefined || emp.columns.department !== undefined)) return 'roster';
  if (childCol !== undefined && nameCol === undefined) return 'children';
  if (emp.columns.employeeNo !== undefined && nameCol !== undefined) return 'employees';
  if (childCol !== undefined) return 'children';
  return null;
}

export function buildColumnMap(rows, kind, override = {}) {
  const aliases = COLUMN_ALIASES[kind] ?? {};
  const normalizedOverride = Object.fromEntries(Object.entries(override).map(([field, header]) => [field, normalizeHeader(header)]));
  let best = { headerRowIndex: -1, columns: {}, matched: 0 };

  const limit = Math.min(rows.length, 10);
  for (let i = 0; i < limit; i += 1) {
    const headerCells = rows[i].map(normalizeHeader);
    const columns = {};
    for (const [field, aliasList] of Object.entries(aliases)) {
      const wanted = normalizedOverride[field] ?? null;
      const candidates = wanted ? [wanted] : aliasList.map(normalizeHeader);
      const idx = headerCells.findIndex(cell => cell && candidates.includes(cell));
      if (idx >= 0) columns[field] = idx;
    }
    const matched = Object.keys(columns).length;
    if (matched > best.matched) best = { headerRowIndex: i, columns, matched };
  }
  // 至少要能识别出 2 列才认为是表头行，避免把数据行误判为表头
  if (best.matched < 2) return { headerRowIndex: -1, columns: {} };
  return { headerRowIndex: best.headerRowIndex, columns: best.columns };
}

// ============ 解析 + 校验（纯函数，便于单测） ============
function readEmployeeRecord(item, sheetName, errors) {
  const employeeNo = item.pick('employeeNo');
  const name = item.pick('name');
  const genderRaw = normalizeGender(item.pick('gender'));
  const hireDateRaw = item.pick('hireDate');
  const hireDate = hireDateRaw ? normalizeDateValue(hireDateRaw) : '';
  const leaveDateRaw = item.pick('leaveDate');
  const leaveDate = leaveDateRaw ? normalizeDateValue(leaveDateRaw) : '';
  const statusRaw = item.pick('employmentStatus');
  let status = normalizeStatus(statusRaw);
  const enabled = normalizeEnabled(item.pick('enabled'));
  const department = item.pick('department') || null;
  const before = errors.length;
  const fail = message => errors.push({ sheet: sheetName, row: item.rowNumber, message });

  if (!employeeNo) fail('缺少工号');
  if (!name) fail('缺少姓名');
  if (genderRaw === '' || genderRaw === 'INVALID') fail(`性别无法识别：${item.pick('gender') || '(空)'}`);
  // 入职日期允许留空（历史花名册中退休人员常无该字段）：留空时保留库中现值，库中也没有才报错
  if (hireDateRaw && !hireDate) fail(`入职日期无法识别：${hireDateRaw}`);
  if (leaveDateRaw && !leaveDate) fail(`离职日期无法识别：${leaveDateRaw}`);
  if (status === 'INVALID') fail(`员工状态无法识别：${statusRaw}`);
  if (hireDate && leaveDate && leaveDate < hireDate) fail(`离职日期(${leaveDate})早于入职日期(${hireDate})`);

  // 状态列缺失时按“部门=退休”判定退休人员（历史花名册常见写法）
  let retiredByDepartment = false;
  if (status === 'ACTIVE' && !statusRaw && department && department.includes('退休')) {
    status = 'RETIRED';
    retiredByDepartment = true;
  }
  const retiredConflict = Boolean(statusRaw && status === 'ACTIVE' && department && department.includes('退休'));
  if (errors.length > before) return { ok: false };
  return {
    ok: true,
    retiredByDepartment,
    retiredConflict,
    hireDateMissing: !hireDate,
    record: { rowNumber: item.rowNumber, employeeNo, name, gender: genderRaw, department, hireDate: hireDate || null, leaveDate: leaveDate || null, employmentStatus: status, enabled }
  };
}

function readChildRecord(item, sheetName, errors, { withGender }) {
  const employeeNo = item.pick('employeeNo');
  const childName = item.pick('childName');
  const genderRaw = withGender && item.pick('gender') ? normalizeGender(item.pick('gender')) : '';
  const birthDateRaw = item.pick('birthDate');
  const birthDate = birthDateRaw ? normalizeDateValue(birthDateRaw) : '';
  const disabledDateRaw = item.pick('disabledDate');
  const disabledDate = disabledDateRaw ? normalizeDateValue(disabledDateRaw) : '';
  const enabled = disabledDate ? false : normalizeEnabled(item.pick('enabled'));
  const before = errors.length;
  const fail = message => errors.push({ sheet: sheetName, row: item.rowNumber, message });

  if (!employeeNo) fail('缺少员工工号');
  if (!childName) fail('缺少子女姓名');
  if (genderRaw === 'INVALID') fail(`子女性别无法识别：${item.pick('gender')}`);
  if (birthDateRaw && !birthDate) fail(`出生日期无法识别：${birthDateRaw}`);
  if (disabledDateRaw && !disabledDate) fail(`子女报销失效日无法识别：${disabledDateRaw}`);
  if (errors.length > before) return { ok: false };
  return { ok: true, record: { rowNumber: item.rowNumber, employeeNo, childName, gender: genderRaw || null, birthDate: birthDate || null, disabledDate: disabledDate || null, enabled } };
}

export function parseMasterData(sheets, { sheetMap = {}, columnMap = {} } = {}) {
  const employees = [];
  const children = [];
  const users = [];
  const errors = [];
  const warnings = [];
  const sheetInfo = [];

  const byKind = {};
  for (const sheet of sheets) {
    const kind = sheetMap[sheet.name] ?? detectSheetKind(sheet.name, sheet.rows);
    sheetInfo.push({ name: sheet.name, kind: kind ?? '未识别', rowCount: sheet.rows.length });
    if (!kind) continue;
    if (byKind[kind]) {
      warnings.push(`Sheet「${sheet.name}」与「${byKind[kind].name}」都被识别为${labelOf(kind)}，仅使用前者`);
      continue;
    }
    byKind[kind] = sheet;
  }

  if (!Object.keys(byKind).length) {
    return {
      employees, children, users, warnings, sheetInfo,
      errors: [{ sheet: '-', row: 0, message: '未找到可导入的数据 Sheet（Sheet 名需包含“员工/职工/人员”“子女”“账号”等关键字，或用 --sheets 显式指定）' }],
      headerRows: {}
    };
  }
  if (!byKind.employees && !byKind.roster) warnings.push('未提供员工数据：不会新增/更新员工，仅按工号匹配库中已有员工处理子女');

  const headerRows = {};
  const nested = { employees: [], children: [], users: [], roster: [] };

  for (const kind of Object.keys(nested)) {
    const sheet = byKind[kind];
    if (!sheet) continue;
    const { headerRowIndex, columns } = buildColumnMap(sheet.rows, kind, columnMap[kind] ?? {});
    headerRows[kind] = { sheet: sheet.name, headerRowIndex, columns };
    if (headerRowIndex < 0) {
      errors.push({ sheet: sheet.name, row: 0, message: `未识别到${labelOf(kind)}表头（至少需包含${requiredHint(kind)}）` });
      continue;
    }
    const dataRows = sheet.rows.slice(headerRowIndex + 1);
    dataRows.forEach((row, i) => {
      const rowNumber = headerRowIndex + i + 2; // Excel 实际行号（1 基）
      const pick = field => (columns[field] === undefined ? '' : String(row[columns[field]] ?? '').trim());
      if (Object.values(columns).every(idx => String(row[idx] ?? '').trim() === '')) return; // 整行空行跳过
      nested[kind].push({ rowNumber, pick, row });
    });
  }

  const seenEmployeeNos = new Set();
  const employeeByNo = new Map();
  let retiredByDepartmentCount = 0;
  let retiredConflictCount = 0;
  let hireDateMissingCount = 0;

  const trackEmployee = parsed => {
    if (parsed.retiredByDepartment) retiredByDepartmentCount += 1;
    if (parsed.retiredConflict) retiredConflictCount += 1;
    if (parsed.hireDateMissing) hireDateMissingCount += 1;
  };

  // ---- 员工行 ----
  for (const item of nested.employees) {
    const rawNo = item.pick('employeeNo');
    const duplicated = Boolean(rawNo && seenEmployeeNos.has(rawNo));
    if (rawNo) seenEmployeeNos.add(rawNo);
    const parsed = readEmployeeRecord(item, headerRows.employees.sheet, errors);
    if (duplicated) errors.push({ sheet: headerRows.employees.sheet, row: item.rowNumber, message: `工号在文件中重复：${rawNo}` });
    if (!parsed.ok || duplicated) continue;
    const { record } = parsed;
    employeeByNo.set(record.employeeNo, record);
    trackEmployee(parsed);
    employees.push(record);
  }

  // ---- 合并表（员工 + 子女同行）：拆成员工与子女两份数据 ----
  if (nested.roster.length) {
    const sheetName = headerRows.roster.sheet;
    for (const item of nested.roster) {
      const parsedEmployee = readEmployeeRecord(item, sheetName, errors);
      if (parsedEmployee.ok) {
        const { record } = parsedEmployee;
        const previous = employeeByNo.get(record.employeeNo);
        if (!previous) {
          seenEmployeeNos.add(record.employeeNo);
          employeeByNo.set(record.employeeNo, record);
          trackEmployee(parsedEmployee);
          employees.push(record);
        } else if (previous.gender !== record.gender || previous.name !== record.name || previous.hireDate !== record.hireDate
          || previous.department !== record.department || previous.employmentStatus !== record.employmentStatus
          || previous.leaveDate !== record.leaveDate) {
          errors.push({ sheet: sheetName, row: item.rowNumber, message: `工号 ${record.employeeNo} 的多行员工信息不一致（第 ${previous.rowNumber} 行与第 ${record.rowNumber} 行）` });
        }
      }
      if (item.pick('childName')) {
        const parsedChild = readChildRecord(item, sheetName, errors, { withGender: false });
        if (parsedChild.ok) children.push(parsedChild.record);
      }
    }
  }

  // ---- 子女行 ----
  if (nested.children.length) {
    for (const item of nested.children) {
      const parsed = readChildRecord(item, headerRows.children.sheet, errors, { withGender: true });
      if (parsed.ok) children.push(parsed.record);
    }
  }

  // ---- 账号行（可选；未提供时按“在职且启用的员工自动建号”处理） ----
  if (nested.users.length) {
    const sheetName = headerRows.users.sheet;
    const seenUsernames = new Set();
    for (const item of nested.users) {
      const username = item.pick('username');
      const roleCode = (item.pick('roleCode') || 'EMPLOYEE').toUpperCase();
      const password = item.pick('password') || null;
      const enabled = normalizeEnabled(item.pick('enabled'));
      const before = errors.length;
      const fail = message => errors.push({ sheet: sheetName, row: item.rowNumber, message });

      if (!username) fail('缺少用户名/工号');
      else if (seenUsernames.has(username)) fail(`用户名在文件中重复：${username}`);
      else seenUsernames.add(username);
      if (!ROLE_CODES.includes(roleCode)) fail(`角色无效：${item.pick('roleCode')}（可选 EMPLOYEE/HR/FINANCE/ADMIN）`);
      if (password) {
        try { validatePasswordPolicy(password, { label: '初始密码' }); } catch (e) { fail(`账号「${username || '(空)'}」${e.message}`); }
      }
      if (errors.length > before) continue;
      users.push({ rowNumber: item.rowNumber, username, roleCode, password, enabled });
    }
  }

  if (retiredByDepartmentCount) {
    warnings.push(`共 ${retiredByDepartmentCount} 条记录无状态列但部门为“退休”，已按退休人员（RETIRED）导入`);
  }
  if (retiredConflictCount) {
    warnings.push(`共 ${retiredConflictCount} 条记录状态为在职但部门为“退休”，已按状态列保留为在职，请确认`);
  }
  if (hireDateMissingCount) {
    warnings.push(`共 ${hireDateMissingCount} 条记录未提供入职日期，导入时将保留库中现有入职日期（库中不存在该员工时会报错）`);
  }
  for (const u of users) {
    if (u.roleCode !== 'EMPLOYEE') continue;
    if (!seenEmployeeNos.has(u.username)) {
      warnings.push(`账号「${u.username}」（第 ${u.rowNumber} 行）未出现在员工数据中，将按库中已有工号匹配`);
    } else {
      const emp = employeeByNo.get(u.username);
      if (emp && !isActiveEmployee(emp)) {
        const statusText = emp.employmentStatus === 'RETIRED' ? '退休' : emp.employmentStatus === 'RESIGNED' ? '离职' : '停用';
        warnings.push(`账号「${u.username}」（第 ${u.rowNumber} 行）对应员工为${statusText}状态，只有在职且启用的员工才能保留账号，导入时会忽略该账号`);
      }
    }
  }

  return { employees, children, users, errors, warnings, sheetInfo, headerRows };
}

function labelOf(kind) {
  return { employees: '员工', children: '子女', users: '账号', roster: '员工+子女合并表' }[kind] ?? kind;
}

function requiredHint(kind) {
  return {
    employees: '“工号”和“姓名”',
    children: '“工号”和“子女姓名”',
    users: '“用户名/工号”',
    roster: '“工号”“员工姓名”和“子女姓名”'
  }[kind] ?? '关键列';
}

// 初始密码校验（与账号管理保持一致；默认仅要求最小长度，可通过环境变量开启强密码）
export function assertPasswordPolicy(password) {
  return validatePasswordPolicy(password, { label: '初始密码' });
}

// ============ 写库（单事务，按唯一键幂等 upsert） ============
export async function importMasterData({ operatorUserId, employees, children, users, defaultPassword, resetPasswords = false, source = '' }) {
  const hashCache = new Map();
  const hashOnce = async plain => {
    if (!hashCache.has(plain)) hashCache.set(plain, await hashPassword(plain));
    return hashCache.get(plain);
  };

  return withTransaction(async client => {
    const stats = {
      employees: { inserted: 0, updated: 0 },
      children: { inserted: 0, updated: 0 },
      users: { inserted: 0, updated: 0, disabled: 0, unchanged: 0, skipped: 0 }
    };

    // 1) 员工：按工号 upsert；入职日期留空时保留库中现值
    const employeeIdByNo = new Map();
    for (const e of employees) {
      const existing = await client.query('SELECT id, hire_date FROM employees WHERE employee_no=$1', [e.employeeNo]);
      if (existing.rowCount) {
        const id = existing.rows[0].id;
        if (!e.hireDate && !existing.rows[0].hire_date) throw new AppError('EMPLOYEE_HIRE_DATE_REQUIRED', `员工 ${e.employeeNo}（第 ${e.rowNumber} 行）缺少入职日期且库中也没有，请补充后重试`, 422);
        const hireDate = e.hireDate ?? existing.rows[0].hire_date;
        await client.query(
          `UPDATE employees SET name=$1,gender=$2,department=$3,hire_date=$4,leave_date=$5,employment_status=$6,enabled=$7,updated_at=NOW() WHERE id=$8`,
          [e.name, e.gender, e.department, hireDate, e.leaveDate, e.employmentStatus, e.enabled, id]
        );
        employeeIdByNo.set(e.employeeNo, id);
        stats.employees.updated += 1;
      } else {
        if (!e.hireDate) throw new AppError('EMPLOYEE_HIRE_DATE_REQUIRED', `员工 ${e.employeeNo}（第 ${e.rowNumber} 行）缺少入职日期，新增员工时必须提供`, 422);
        const inserted = await client.query(
          `INSERT INTO employees(employee_no,name,gender,department,hire_date,leave_date,employment_status,enabled) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [e.employeeNo, e.name, e.gender, e.department, e.hireDate, e.leaveDate, e.employmentStatus, e.enabled]
        );
        employeeIdByNo.set(e.employeeNo, inserted.rows[0].id);
        stats.employees.inserted += 1;
      }
    }

    // 2) 子女：按（员工 + 姓名 + 出生日期）upsert；工号不存在时回查数据库
    for (const c of children) {
      let employeeId = employeeIdByNo.get(c.employeeNo);
      if (!employeeId) {
        const found = await client.query('SELECT id FROM employees WHERE employee_no=$1', [c.employeeNo]);
        if (!found.rowCount) throw new AppError('CHILD_EMPLOYEE_NOT_FOUND', `子女第 ${c.rowNumber} 行：员工工号 ${c.employeeNo} 在文件中与库中均不存在`, 422);
        employeeId = found.rows[0].id;
      }
      const existing = await client.query(
        `SELECT id FROM employee_children WHERE employee_id=$1 AND child_name=$2 AND COALESCE(birth_date,'1900-01-01')=COALESCE($3::date,'1900-01-01')`,
        [employeeId, c.childName, c.birthDate]
      );
      if (existing.rowCount) {
        await client.query('UPDATE employee_children SET gender=$1,enabled=$2,disabled_date=$3,updated_at=NOW() WHERE id=$4', [c.gender, c.enabled, c.disabledDate ?? null, existing.rows[0].id]);
        stats.children.updated += 1;
      } else {
        await client.query('INSERT INTO employee_children(employee_id,child_name,gender,birth_date,enabled,disabled_date) VALUES($1,$2,$3,$4,$5,$6)', [employeeId, c.childName, c.gender, c.birthDate, c.enabled, c.disabledDate ?? null]);
        stats.children.inserted += 1;
      }
    }

    // 3) 账号：只为“在职且启用”的员工按“用户名=工号”建号/维护；账号 Sheet 可覆盖角色/密码/启用。
    //    退休、离职、已停用员工不建号；其已有的 EMPLOYEE 账号会被停用（不删除，保留审计关联）。
    const userOverrides = new Map(users.map(u => [u.username, u]));
    const targets = [];
    for (const e of employees) {
      const employeeId = employeeIdByNo.get(e.employeeNo);
      const override = userOverrides.get(e.employeeNo);
      if (isActiveEmployee(e)) {
        const roleCode = override?.roleCode ?? 'EMPLOYEE';
        targets.push({
          username: e.employeeNo,
          roleCode,
          password: override?.password ?? defaultPassword,
          enabled: override?.enabled ?? e.enabled,
          employeeId: roleCode === 'EMPLOYEE' ? employeeId : null
        });
        if (override) userOverrides.delete(e.employeeNo);
      } else {
        // 非在职员工的账号行（如旧导出文件）直接忽略，不建号也不启用
        if (override) { userOverrides.delete(e.employeeNo); stats.users.skipped += 1; }
        const existing = await client.query(
          `SELECT id, enabled FROM users
           WHERE role_code = 'EMPLOYEE' AND (employee_id = $1 OR username = $2)
           ORDER BY CASE WHEN employee_id = $1 THEN 0 ELSE 1 END, id
           LIMIT 1`,
          [employeeId, e.employeeNo]
        );
        if (existing.rowCount) {
          if (existing.rows[0].enabled) {
            await client.query('UPDATE users SET enabled=false, updated_at=NOW() WHERE id=$1', [existing.rows[0].id]);
            stats.users.disabled += 1;
          } else {
            stats.users.unchanged += 1;
          }
        }
      }
    }
    for (const u of userOverrides.values()) {
      const found = await client.query('SELECT id, enabled, employment_status FROM employees WHERE employee_no=$1', [u.username]);
      const emp = found.rows[0] ?? null;
      if (u.roleCode === 'EMPLOYEE' && !(emp && emp.enabled === true && emp.employment_status === 'ACTIVE')) {
        // 员工角色必须绑定在职且启用的员工；找不到或不满足条件时跳过并计入 skipped
        stats.users.skipped += 1;
        continue;
      }
      targets.push({
        username: u.username,
        roleCode: u.roleCode,
        password: u.password ?? defaultPassword,
        enabled: u.enabled,
        employeeId: u.roleCode === 'EMPLOYEE' ? emp.id : null
      });
    }

    for (const t of targets) {
      if (!t.password) throw new AppError('PASSWORD_REQUIRED', `账号「${t.username}」缺少初始密码，请通过 --password 指定或在该行填写初始密码`, 422);
      const existing = await client.query('SELECT id, role_code, employee_id, enabled FROM users WHERE username=$1', [t.username]);
      if (existing.rowCount) {
        // 已存在的管理类账号（非员工账号）不覆盖，避免误改管理员权限
        if (existing.rows[0].role_code !== 'EMPLOYEE') { stats.users.skipped += 1; continue; }
        const passwordHash = resetPasswords ? await hashOnce(t.password) : null;
        const cur = existing.rows[0];
        const same = !passwordHash && cur.role_code === t.roleCode
          && (cur.employee_id ?? null) === (t.employeeId ?? null)
          && cur.enabled === t.enabled;
        if (same) { stats.users.unchanged += 1; continue; }
        if (passwordHash) {
          await client.query('UPDATE users SET role_code=$1,employee_id=$2,enabled=$3,must_change_password=true,password_hash=$4,updated_at=NOW() WHERE id=$5', [t.roleCode, t.employeeId, t.enabled, passwordHash, existing.rows[0].id]);
        } else {
          await client.query('UPDATE users SET role_code=$1,employee_id=$2,enabled=$3,updated_at=NOW() WHERE id=$4', [t.roleCode, t.employeeId, t.enabled, existing.rows[0].id]);
        }
        stats.users.updated += 1;
      } else {
        const passwordHash = await hashOnce(t.password);
        await client.query('INSERT INTO users(username,password_hash,role_code,employee_id,enabled,must_change_password) VALUES($1,$2,$3,$4,$5,true)', [t.username, passwordHash, t.roleCode, t.employeeId, t.enabled]);
        stats.users.inserted += 1;
      }
    }

    await client.query(
      `INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json) VALUES($1,'MASTER_DATA','IMPORT_EXCEL','BATCH',$2,$3::jsonb)`,
      [operatorUserId ?? null, String(Date.now()), JSON.stringify({ source, ...stats })]
    );
    return stats;
  });
}

// ============ 写库前比对（只读）：给出“将新增 / 将更新 / 无变化”的数量与差异样例 ============
const SAMPLE_LIMIT = 5;

function pushSample(group, text) {
  if (group.sample.length < SAMPLE_LIMIT) group.sample.push(text);
}

export async function previewChanges({ employees, children, users }) {
  const result = {
    employees: { insert: 0, update: 0, unchanged: 0, sample: [] },
    children: { insert: 0, update: 0, unchanged: 0, sample: [] },
    users: { insert: 0, update: 0, disabled: 0, unchanged: 0, skipped: 0, sample: [] },
    warnings: []
  };

  const employeeNos = [...new Set([...employees.map(e => e.employeeNo), ...users.map(u => u.username)])];
  const employeeRows = employeeNos.length
    ? (await query(`SELECT id, employee_no, name, gender, department, hire_date, leave_date, employment_status, enabled FROM employees WHERE employee_no = ANY($1::text[])`, [employeeNos])).rows
    : [];
  const employeeByNo = new Map(employeeRows.map(r => [r.employee_no, r]));

  for (const e of employees) {
    const cur = employeeByNo.get(e.employeeNo);
    if (!cur) {
      result.employees.insert += 1;
      pushSample(result.employees, `+ 新增员工 ${e.employeeNo} ${e.name}（${e.department ?? '无部门'}）`);
      continue;
    }
    const diff = [];
    if (cur.name !== e.name) diff.push(`姓名 ${cur.name}→${e.name}`);
    if (cur.gender !== e.gender) diff.push(`性别 ${cur.gender}→${e.gender}`);
    if ((cur.department ?? null) !== e.department) diff.push(`部门 ${cur.department ?? '(空)'}→${e.department ?? '(空)'}`);
    if (e.hireDate && toYmd(cur.hire_date) !== e.hireDate) diff.push(`入职日期 ${toYmd(cur.hire_date)}→${e.hireDate}`);
    if ((cur.leave_date ? toYmd(cur.leave_date) : null) !== e.leaveDate) diff.push(`离职日期 ${cur.leave_date ? toYmd(cur.leave_date) : '(空)'}→${e.leaveDate ?? '(空)'}`);
    if (cur.employment_status !== e.employmentStatus) diff.push(`状态 ${cur.employment_status}→${e.employmentStatus}`);
    if (cur.enabled !== e.enabled) diff.push(`启用 ${cur.enabled}→${e.enabled}`);
    if (diff.length) {
      result.employees.update += 1;
      pushSample(result.employees, `~ 更新员工 ${e.employeeNo} ${e.name}｜${diff.join('，')}`);
    } else {
      result.employees.unchanged += 1;
    }
  }

  for (const e of employees) {
    if (!e.hireDate && !employeeByNo.has(e.employeeNo)) {
      result.warnings.push(`员工 ${e.employeeNo}（第 ${e.rowNumber} 行）缺少入职日期且库中不存在，导入会失败`);
    }
  }

  const childRows = employeeNos.length
    ? (await query(`
        SELECT e.employee_no, c.child_name, c.gender, c.birth_date, c.enabled, c.disabled_date
        FROM employee_children c JOIN employees e ON e.id = c.employee_id
        WHERE e.employee_no = ANY($1::text[])`, [employeeNos])).rows
    : [];
  const childKey = (no, name, birth) => `${no}||${name}||${birth ?? ''}`;
  const childByKey = new Map(childRows.map(r => [childKey(r.employee_no, r.child_name, r.birth_date ? toYmd(r.birth_date) : null), r]));
  for (const c of children) {
    const cur = childByKey.get(childKey(c.employeeNo, c.childName, c.birthDate));
    if (!cur) {
      result.children.insert += 1;
      pushSample(result.children, `+ 新增子女 ${c.employeeNo} / ${c.childName}${c.enabled ? '' : '（停用）'}`);
      continue;
    }
    const diff = [];
    if ((cur.gender ?? null) !== c.gender) diff.push(`性别 ${cur.gender ?? '(空)'}→${c.gender ?? '(空)'}`);
    if (cur.enabled !== c.enabled) diff.push(`启用 ${cur.enabled}→${c.enabled}`);
    if ((cur.disabled_date ? toYmd(cur.disabled_date) : null) !== c.disabledDate) diff.push(`失效日 ${cur.disabled_date ? toYmd(cur.disabled_date) : '(空)'}→${c.disabledDate ?? '(空)'}`);
    if (diff.length) {
      result.children.update += 1;
      pushSample(result.children, `~ 更新子女 ${c.employeeNo} / ${c.childName}｜${diff.join('，')}`);
    } else {
      result.children.unchanged += 1;
    }
  }
  for (const c of children) {
    if (!employeeByNo.has(c.employeeNo) && !employees.some(e => e.employeeNo === c.employeeNo)) {
      result.warnings.push(`子女第 ${c.rowNumber} 行：员工工号 ${c.employeeNo} 在文件中与库中均不存在，导入会失败`);
    }
  }

  // 账号预览：与 importMasterData 规则保持一致（只有在职且启用的员工才有账号）
  const usernames = [...new Set([...employees.map(e => e.employeeNo), ...users.map(u => u.username)])];
  const boundEmployeeIds = [...new Set(employees.map(e => employeeByNo.get(e.employeeNo)?.id).filter(Boolean))];
  const userRows = usernames.length || boundEmployeeIds.length
    ? (await query(
      `SELECT id, username, role_code, employee_id, enabled FROM users
       WHERE username = ANY($1::text[]) OR employee_id = ANY($2::bigint[])`,
      [usernames, boundEmployeeIds]
    )).rows
    : [];
  const userByName = new Map(userRows.map(r => [r.username, r]));
  const userByEmployeeId = new Map();
  for (const r of userRows) if (r.role_code === 'EMPLOYEE' && r.employee_id !== null) userByEmployeeId.set(r.employee_id, r);

  const overrideByUsername = new Map(users.map(u => [u.username, u]));
  const targets = [];
  // 1) 文件里的员工：在职且启用才需要账号；退休/离职/停用员工已有的 EMPLOYEE 账号将被停用
  for (const e of employees) {
    const override = overrideByUsername.get(e.employeeNo);
    if (isActiveEmployee(e)) {
      const roleCode = override?.roleCode ?? 'EMPLOYEE';
      targets.push({ username: e.employeeNo, roleCode, enabled: override?.enabled ?? e.enabled, employeeId: roleCode === 'EMPLOYEE' ? (employeeByNo.get(e.employeeNo)?.id ?? null) : null });
      if (override) overrideByUsername.delete(e.employeeNo);
    } else {
      if (override) {
        overrideByUsername.delete(e.employeeNo);
        result.users.skipped += 1;
        if (override.roleCode !== 'EMPLOYEE') result.warnings.push(`账号「${override.username}」（第 ${override.rowNumber} 行）对应员工为${employmentStatusLabel(e.employmentStatus)}状态，导入时会忽略该账号`);
      }
      const empId = employeeByNo.get(e.employeeNo)?.id ?? null;
      const cur = (empId !== null ? userByEmployeeId.get(empId) : null) ?? userByName.get(e.employeeNo);
      if (cur && cur.role_code === 'EMPLOYEE') {
        if (cur.enabled) {
          result.users.disabled += 1;
          pushSample(result.users, `~ 停用非在职员工账号 ${cur.username}（${e.name} ${employmentStatusLabel(e.employmentStatus)}）`);
        } else {
          result.users.unchanged += 1;
        }
      }
    }
  }
  // 2) 仅出现在账号 Sheet、不在员工名单中的行
  for (const u of overrideByUsername.values()) {
    if (u.roleCode === 'EMPLOYEE') {
      const emp = employeeByNo.get(u.username);
      if (!emp || !isActiveEmployee(emp)) {
        result.warnings.push(`账号「${u.username}」（第 ${u.rowNumber} 行）对应员工不存在、非在职或已停用，导入时会跳过`);
        result.users.skipped += 1;
        continue;
      }
      targets.push({ username: u.username, roleCode: 'EMPLOYEE', enabled: u.enabled, employeeId: emp.id });
    } else {
      targets.push({ username: u.username, roleCode: u.roleCode, enabled: u.enabled, employeeId: null });
    }
  }
  for (const t of targets) {
    const cur = userByName.get(t.username);
    if (!cur) {
      result.users.insert += 1;
      pushSample(result.users, `+ 新建账号 ${t.username}（${t.roleCode}，首次登录强制改密）`);
      continue;
    }
    if (cur.role_code !== 'EMPLOYEE') {
      result.users.skipped += 1;
      pushSample(result.users, `= 跳过已有 ${cur.role_code} 账号 ${t.username}（不修改）`);
      continue;
    }
    const diff = [];
    if (cur.role_code !== t.roleCode) diff.push(`角色 ${cur.role_code}→${t.roleCode}`);
    if ((cur.employee_id ?? null) !== (t.employeeId ?? null)) diff.push(`绑定员工 ${cur.employee_id ?? '(空)'}→${t.employeeId ?? '(空)'}`);
    if (cur.enabled !== t.enabled) diff.push(`启用 ${cur.enabled}→${t.enabled}`);
    if (diff.length) {
      result.users.update += 1;
      pushSample(result.users, `~ 更新账号 ${t.username}｜${diff.join('，')}`);
    } else {
      result.users.unchanged += 1;
    }
  }

  return result;
}

// CLI/上层便捷入口：读文件 → 解析 → 校验
export async function inspectAndParse(filePath, options = {}) {
  const sheets = await readWorkbook(filePath, { sheetNames: options.sheetNames });
  return { sheets, parsed: parseMasterData(sheets, options) };
}

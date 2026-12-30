import { query, withTransaction } from '../db/pool.js';
import { AppError } from '../utils/http.js';
import { hashPassword, validatePasswordPolicy } from '../utils/password.js';
import { normalizeDateValue, readWorkbook, toYmd } from '../utils/xlsx.js';

// ============ 表头别名（中英文/常见导出变体） ============
export const COLUMN_ALIASES = {
  // 统一账号 Sheet：员工资料 + 登录账号
  accounts: {
    employeeNo: ['工号', '员工工号', '员工编号', '人员编号', '工号代码', '员工号', '员工编码', '编号', 'employeeno', 'employee_no'],
    name: ['职工姓名', '员工姓名', '姓名', '名字', 'name'],
    gender: ['性别', 'gender'],
    department: ['部门', '所属部门', '部门名称', '科室', 'department'],
    employeeCategory: ['员工属性', '员工类别', '员工分类', '人员属性', '人员类别', 'employeecategory', 'employee_category'],
    hireDate: ['入职日期', '入职时间', '入职', '入公司日', '入公司日期', '到岗日期', 'hiredate', 'hire_date'],
    leaveDate: ['离职日期', '离职时间', '离职', 'leavedate', 'leave_date'],
    employmentStatus: ['状态', '员工状态', '用工状态', '在职状态', 'employmentstatus', 'employment_status'],
    enabled: ['启用', '是否启用', '是否有效', 'enabled'],
    username: ['用户名', '账号', '登录名', '登录账号', '账号名', 'username'],
    roleCode: ['角色', '角色编码', '用户角色', 'rolecode', 'role_code', 'role'],
    password: ['初始密码', '密码', 'password']
  },
  // 旧格式：独立员工 Sheet
  employees: {
    employeeNo: ['工号', '员工工号', '员工编号', '人员编号', '工号代码', '员工号', '员工编码', '编号', 'employeeno', 'employee_no'],
    name: ['职工姓名', '员工姓名', '姓名', '名字', 'name'],
    gender: ['性别', 'gender'],
    department: ['部门', '所属部门', '部门名称', '科室', 'department'],
    employeeCategory: ['员工属性', '员工类别', '员工分类', '人员属性', '人员类别', 'employeecategory', 'employee_category'],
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
  // 旧格式：独立账号 Sheet（仅账号字段，按工号与员工匹配）
  users: {
    username: ['用户名', '账号', '登录名', '登录账号', '工号', '员工工号', 'username'],
    roleCode: ['角色', '角色编码', '用户角色', 'rolecode', 'role_code', 'role'],
    password: ['初始密码', '密码', 'password'],
    enabled: ['启用', '是否启用', 'enabled']
  }
};

// “员工+子女合并表”：同一行同时含员工字段与子女字段（如花名册），需拆成员工账号与子女数据
COLUMN_ALIASES.roster = {
  ...COLUMN_ALIASES.employees,
  childName: COLUMN_ALIASES.children.childName,
  birthDate: COLUMN_ALIASES.children.birthDate,
  disabledDate: COLUMN_ALIASES.children.disabledDate
};

// 导入模板（--template）结构与导出格式（master-data-export.service.js 的 MASTER_SHEETS）一致
export const TEMPLATE_SHEETS = [
  {
    name: '员工账号',
    headers: ['工号*', '姓名*', '性别*', '部门', '员工属性', '入职日期*', '离职日期', '状态', '用户名', '角色', '初始密码', '启用'],
    sample: ['5000107', '张三', '男', '品质', '直接员工', '2015-10-21', '', '在职', '5000107', 'EMPLOYEE', '', '是']
  },
  {
    name: '子女',
    headers: ['工号*', '子女姓名*', '性别', '出生日期', '子女报销失效日', '启用'],
    sample: ['5000107', '张小宝', '男', '2018-05-01', '', '是']
  }
];

const SHEET_KEYWORDS = {
  users: ['账号', '账户', '用户', '登录', 'account', 'user', 'login'],
  children: ['子女', '孩子', 'child'],
  employees: ['员工', '职工', '人员', '花名册', '主数据', 'employee', 'staff']
};

const ROLE_CODES = ['EMPLOYEE', 'HR', 'FINANCE', 'ADMIN'];
const STATUS_CODES = ['ACTIVE', 'RESIGNED', 'RETIRED'];
const CATEGORY_CODES = ['MANAGEMENT', 'DIRECT', 'INDIRECT'];
const CATEGORY_ZH = { '管理': 'MANAGEMENT', '直接员工': 'DIRECT', '间接员工': 'INDIRECT' };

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

function normalizeCategory(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (CATEGORY_CODES.includes(upper)) return upper;
  if (CATEGORY_ZH[raw]) return CATEGORY_ZH[raw];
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
  const acc = buildColumnMap(rows ?? [], 'accounts');
  const emp = buildColumnMap(rows ?? [], 'employees');
  const child = buildColumnMap(rows ?? [], 'children');
  const user = buildColumnMap(rows ?? [], 'users');
  const hasProfile = acc.columns.name !== undefined || acc.columns.gender !== undefined
    || acc.columns.hireDate !== undefined || acc.columns.department !== undefined;
  const hasAccount = acc.columns.username !== undefined || acc.columns.roleCode !== undefined || acc.columns.password !== undefined;
  // 子女列需具备“子女”专属特征：仅出现“姓名”列时不能判定为子女表（员工表也有姓名列）
  const childHeaderText = child.columns.childName !== undefined && child.headerRowIndex >= 0
    ? normalizeHeader(rows?.[child.headerRowIndex]?.[child.columns.childName]) : '';
  const childSpecific = child.columns.childName !== undefined && (
    ['子女姓名', '子女', '孩子姓名', 'childname', 'child_name'].includes(childHeaderText)
    || child.columns.birthDate !== undefined || child.columns.disabledDate !== undefined
  );

  if (name.includes('子女') || name.includes('孩子') || name.includes('child')) return 'children';
  // 统一员工账号表：同时包含员工资料列与账号列
  if (hasAccount && hasProfile && acc.columns.employeeNo !== undefined) return 'accounts';
  // 旧版账号表：仅有用户名/角色/密码等账号列
  if (hasAccount && !hasProfile && acc.columns.username !== undefined) return 'users';
  // 旧版员工+子女合并表
  if (childSpecific && emp.columns.employeeNo !== undefined
    && (emp.columns.name !== undefined || emp.columns.hireDate !== undefined || emp.columns.department !== undefined)) return 'roster';
  if (childSpecific && emp.columns.name === undefined) return 'children';
  if (emp.columns.employeeNo !== undefined && emp.columns.name !== undefined) {
    if (hasAccount) return 'accounts';
    return 'employees';
  }
  if (childSpecific) return 'children';
  for (const kind of ['users', 'children', 'employees']) {
    if (SHEET_KEYWORDS[kind].some(k => name.includes(k))) {
      if (kind === 'users' && hasProfile) return 'accounts';
      return kind;
    }
  }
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
  if (best.matched < 2) return { headerRowIndex: -1, columns: {} };
  return best;
}

// ============ 解析 + 校验（纯函数，便于单测） ============
function readProfile(item, sheetName, errors) {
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
  const categoryRaw = item.pick('employeeCategory');
  const employeeCategory = normalizeCategory(categoryRaw);
  const before = errors.length;
  const fail = message => errors.push({ sheet: sheetName, row: item.rowNumber, message });

  if (!employeeNo) fail('缺少工号');
  if (!name) fail('缺少姓名');
  if (genderRaw === '' || genderRaw === 'INVALID') fail(`性别无法识别：${item.pick('gender') || '(空)'}`);
  if (categoryRaw && employeeCategory === 'INVALID') fail(`员工属性无法识别：${categoryRaw}（可选 管理/直接员工/间接员工）`);
  if (hireDateRaw && !hireDate) fail(`入职日期无法识别：${hireDateRaw}`);
  if (leaveDateRaw && !leaveDate) fail(`离职日期无法识别：${leaveDateRaw}`);
  if (status === 'INVALID') fail(`员工状态无法识别：${statusRaw}`);
  if (hireDate && leaveDate && leaveDate < hireDate) fail(`离职日期(${leaveDate})早于入职日期(${hireDate})`);

  let retiredByDepartment = false;
  if (status === 'ACTIVE' && !statusRaw && department && department.includes('退休')) {
    status = 'RETIRED';
    retiredByDepartment = true;
  }
  const retiredConflict = Boolean(statusRaw && status === 'ACTIVE' && department && department.includes('退休'));
  if (errors.length > before) return { ok: false };
  return {
    ok: true,
    flags: { retiredByDepartment, retiredConflict, hireDateMissing: !hireDate },
    record: {
      rowNumber: item.rowNumber, employeeNo, name, gender: genderRaw, department, employeeCategory,
      hireDate: hireDate || null, leaveDate: leaveDate || null, employmentStatus: status, enabled
    }
  };
}

function readEmployeeRecord(item, sheetName, errors) {
  return readProfile(item, sheetName, errors);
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

function readAccountRecord(item, sheetName, errors) {
  const parsed = readProfile(item, sheetName, errors);
  const before = errors.length;
  const fail = message => errors.push({ sheet: sheetName, row: item.rowNumber, message });
  const usernameRaw = item.pick('username');
  const username = usernameRaw || null;
  if (username && (username.length > 50 || /\s/.test(username))) fail(`用户名不合法：${username}（不能含空格且不超过50位）`);
  const roleRaw = item.pick('roleCode').toUpperCase();
  const roleCode = roleRaw || null;
  if (roleCode && !ROLE_CODES.includes(roleCode)) fail(`角色无效：${item.pick('roleCode')}（可选 EMPLOYEE/HR/FINANCE/ADMIN）`);
  const password = item.pick('password') || null;
  if (password) {
    try { validatePasswordPolicy(password, { label: '初始密码' }); } catch (e) { fail(`账号「${username || item.pick('employeeNo') || '(空)'}」${e.message}`); }
  }
  if (!parsed.ok || errors.length > before) return { ok: false };
  return {
    ok: true,
    flags: parsed.flags,
    record: { ...parsed.record, username, roleCode, password }
  };
}

function labelOf(kind) {
  return { accounts: '员工账号', employees: '员工', children: '子女', users: '账号', roster: '员工+子女合并表' }[kind] ?? kind;
}

function requiredHint(kind) {
  return {
    accounts: '“工号”“姓名”“性别”“入职日期”',
    employees: '“工号”和“姓名”',
    children: '“工号”和“子女姓名”',
    users: '“用户名/工号”',
    roster: '“工号”“员工姓名”和“子女姓名”'
  }[kind] ?? '关键列';
}

export function parseMasterData(sheets, { sheetMap = {}, columnMap = {} } = {}) {
  const accounts = [];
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
      accounts, children, warnings, sheetInfo,
      errors: [{ sheet: '-', row: 0, message: '未找到可导入的数据 Sheet（Sheet 名需包含“员工账号/员工/职工/人员”“子女”等关键字，或用 --sheets 显式指定）' }],
      headerRows: {}
    };
  }
  if (!byKind.accounts && !byKind.employees && !byKind.roster) {
    warnings.push('未提供员工数据：不会新增/更新员工账号，仅按工号匹配库中已有账号处理子女');
  }

  const headerRows = {};
  const nested = { accounts: [], employees: [], children: [], users: [], roster: [] };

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
      const rowNumber = headerRowIndex + i + 2;
      const pick = field => (columns[field] === undefined ? '' : String(row[columns[field]] ?? '').trim());
      if (Object.values(columns).every(idx => String(row[idx] ?? '').trim() === '')) return;
      nested[kind].push({ rowNumber, pick, row });
    });
  }

  const seenEmployeeNos = new Set();
  const employeeByNo = new Map();
  let retiredByDepartmentCount = 0;
  let retiredConflictCount = 0;
  let hireDateMissingCount = 0;
  const trackFlags = flags => {
    if (flags.retiredByDepartment) retiredByDepartmentCount += 1;
    if (flags.retiredConflict) retiredConflictCount += 1;
    if (flags.hireDateMissing) hireDateMissingCount += 1;
  };

  // ---- 统一员工账号行 ----
  if (nested.accounts.length) {
    const sheetName = headerRows.accounts.sheet;
    for (const item of nested.accounts) {
      const rawNo = item.pick('employeeNo');
      const duplicated = Boolean(rawNo && seenEmployeeNos.has(rawNo));
      if (rawNo) seenEmployeeNos.add(rawNo);
      const parsed = readAccountRecord(item, sheetName, errors);
      if (duplicated) errors.push({ sheet: sheetName, row: item.rowNumber, message: `工号在文件中重复：${rawNo}` });
      if (!parsed.ok || duplicated) continue;
      accounts.push(parsed.record);
      employeeByNo.set(parsed.record.employeeNo, parsed.record);
      trackFlags(parsed.flags);
    }
  }

  // ---- 旧格式员工行 ----
  const legacyEmployees = [];
  if (nested.employees.length) {
    for (const item of nested.employees) {
      const rawNo = item.pick('employeeNo');
      const duplicated = Boolean(rawNo && seenEmployeeNos.has(rawNo));
      if (rawNo) seenEmployeeNos.add(rawNo);
      const parsed = readEmployeeRecord(item, headerRows.employees.sheet, errors);
      if (duplicated) errors.push({ sheet: headerRows.employees.sheet, row: item.rowNumber, message: `工号在文件中重复：${rawNo}` });
      if (!parsed.ok || duplicated) continue;
      legacyEmployees.push(parsed.record);
      employeeByNo.set(parsed.record.employeeNo, parsed.record);
      trackFlags(parsed.flags);
    }
  }

  // ---- 旧格式合并表（员工 + 子女同行） ----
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
          legacyEmployees.push(record);
          trackFlags(parsedEmployee.flags);
        } else if (previous.gender !== record.gender || previous.name !== record.name || previous.hireDate !== record.hireDate
          || previous.department !== record.department || previous.employmentStatus !== record.employmentStatus
          || previous.leaveDate !== record.leaveDate || previous.employeeCategory !== record.employeeCategory) {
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

  // ---- 旧格式账号行 ----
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

  // ---- 旧格式员工 + 账号 Sheet 合并为统一账号记录 ----
  const overrideByUsername = new Map(users.map(u => [u.username, u]));
  for (const e of legacyEmployees) {
    const override = overrideByUsername.get(e.employeeNo);
    accounts.push({
      ...e,
      username: override?.username ?? e.employeeNo,
      roleCode: override?.roleCode ?? null,
      password: override?.password ?? null,
      enabled: e.enabled && (override?.enabled ?? true)
    });
    if (override) overrideByUsername.delete(e.employeeNo);
  }
  // 仅出现在旧账号 Sheet、无员工数据的行：按独立管理账号导入（自动补基础员工资料）
  for (const u of overrideByUsername.values()) {
    accounts.push({
      rowNumber: u.rowNumber, employeeNo: u.username, name: u.username, gender: 'M', department: '系统管理',
      employeeCategory: 'MANAGEMENT', hireDate: '2000-01-01', leaveDate: null, employmentStatus: 'ACTIVE',
      enabled: u.enabled, username: u.username, roleCode: u.roleCode, password: u.password, standalone: true
    });
    warnings.push(`账号「${u.username}」未对应员工数据，将按独立账号导入并自动补齐基础员工资料`);
  }

  // 文件内用户名重复检查（未填写用户名时默认取工号）
  const seenUsernames = new Map();
  for (const a of accounts) {
    const uname = a.username || a.employeeNo;
    if (seenUsernames.has(uname)) {
      errors.push({ sheet: '员工账号', row: a.rowNumber, message: `用户名在文件中重复：${uname}（第${seenUsernames.get(uname)}行与第${a.rowNumber}行）` });
    } else {
      seenUsernames.set(uname, a.rowNumber);
    }
  }

  if (retiredByDepartmentCount) warnings.push(`共 ${retiredByDepartmentCount} 条记录无状态列但部门为“退休”，已按退休人员（RETIRED）导入`);
  if (retiredConflictCount) warnings.push(`共 ${retiredConflictCount} 条记录状态为在职但部门为“退休”，已按状态列保留为在职，请确认`);
  if (hireDateMissingCount) warnings.push(`共 ${hireDateMissingCount} 条记录未提供入职日期，导入时将保留库中现有入职日期（库中不存在该账号/员工时会报错）`);

  return { accounts, children, errors, warnings, sheetInfo, headerRows };
}

// 初始密码校验（与账号管理保持一致；默认仅要求最小长度，可通过环境变量开启强密码）
export function assertPasswordPolicy(password) {
  return validatePasswordPolicy(password, { label: '初始密码' });
}

function localYmd(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ============ 写库（单事务，按工号统一 upsert 账号与员工资料） ============
export async function importMasterData({ operatorUserId, accounts, children, defaultPassword, resetPasswords = false, source = '' }) {
  const hashCache = new Map();
  const hashOnce = async plain => {
    if (!hashCache.has(plain)) hashCache.set(plain, await hashPassword(plain));
    return hashCache.get(plain);
  };

  return withTransaction(async client => {
    const stats = {
      accounts: { inserted: 0, updated: 0, unchanged: 0 },
      children: { inserted: 0, updated: 0, unchanged: 0 }
    };
    const accountIdByNo = new Map();

    for (const a of accounts) {
      const existing = (await client.query('SELECT * FROM accounts WHERE employee_no=$1', [a.employeeNo])).rows[0] ?? null;
      // 旧格式中独立管理账号已存在时跳过，避免覆盖其员工资料
      if (a.standalone && existing && existing.role_code !== 'EMPLOYEE') {
        accountIdByNo.set(a.employeeNo, existing.id);
        stats.accounts.unchanged += 1;
        continue;
      }
      const username = a.username || existing?.username || a.employeeNo;
      const roleCode = a.roleCode || existing?.role_code || 'EMPLOYEE';
      const category = a.employeeCategory ?? existing?.employee_category ?? 'DIRECT';
      const hireDate = a.hireDate ?? existing?.hire_date ?? null;
      if (!hireDate) {
        throw new AppError('EMPLOYEE_HIRE_DATE_REQUIRED', `账号 ${a.employeeNo}（第 ${a.rowNumber} 行）缺少入职日期且库中也没有，请补充后重试`, 422);
      }
      const password = a.password || defaultPassword || null;

      if (existing) {
        const conflict = await client.query('SELECT id FROM accounts WHERE username=$1 AND id<>$2', [username, existing.id]);
        if (conflict.rowCount) throw new AppError('USERNAME_DUPLICATE', `用户名“${username}”已被其他账号占用（第 ${a.rowNumber} 行）`, 409);
        const same = existing.name === a.name && existing.gender === a.gender
          && (existing.department ?? null) === (a.department ?? null)
          && existing.employee_category === category
          && toYmd(existing.hire_date) === hireDate
          && ((existing.leave_date ? toYmd(existing.leave_date) : null) === (a.leaveDate ?? null))
          && existing.employment_status === a.employmentStatus
          && existing.enabled === a.enabled
          && existing.username === username
          && existing.role_code === roleCode;
        if (same && !resetPasswords) {
          stats.accounts.unchanged += 1;
        } else {
          if (resetPasswords) {
            if (!password) throw new AppError('PASSWORD_REQUIRED', `账号「${username}」缺少初始密码，请通过 --password 指定或在该行填写初始密码`, 422);
            const hash = await hashOnce(password);
            await client.query(
              `UPDATE accounts SET name=$1,gender=$2,department=$3,employee_category=$4,hire_date=$5,leave_date=$6,
                 employment_status=$7,enabled=$8,username=$9,role_code=$10,password_hash=$11,must_change_password=true,updated_at=NOW()
               WHERE id=$12`,
              [a.name, a.gender, a.department, category, hireDate, a.leaveDate, a.employmentStatus, a.enabled, username, roleCode, hash, existing.id]
            );
          } else {
            await client.query(
              `UPDATE accounts SET name=$1,gender=$2,department=$3,employee_category=$4,hire_date=$5,leave_date=$6,
                 employment_status=$7,enabled=$8,username=$9,role_code=$10,updated_at=NOW()
               WHERE id=$11`,
              [a.name, a.gender, a.department, category, hireDate, a.leaveDate, a.employmentStatus, a.enabled, username, roleCode, existing.id]
            );
          }
          stats.accounts.updated += 1;
        }
        accountIdByNo.set(a.employeeNo, existing.id);
      } else {
        if (!password) throw new AppError('PASSWORD_REQUIRED', `账号「${username}」缺少初始密码，请通过 --password 指定或在该行填写初始密码`, 422);
        validatePasswordPolicy(password, { label: '初始密码' });
        const conflict = await client.query('SELECT 1 FROM accounts WHERE username=$1', [username]);
        if (conflict.rowCount) throw new AppError('USERNAME_DUPLICATE', `用户名“${username}”已存在（第 ${a.rowNumber} 行），请更换用户名`, 409);
        const hash = await hashOnce(password);
        const inserted = await client.query(
          `INSERT INTO accounts(
             employee_no,name,gender,department,employee_category,hire_date,leave_date,employment_status,enabled,
             username,password_hash,role_code,must_change_password
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true) RETURNING id`,
          [a.employeeNo, a.name, a.gender, a.department, category, hireDate, a.leaveDate, a.employmentStatus, a.enabled, username, hash, roleCode]
        );
        accountIdByNo.set(a.employeeNo, inserted.rows[0].id);
        stats.accounts.inserted += 1;
      }
    }

    // 子女：按（账号 + 姓名 + 出生日期）upsert；工号不存在时回查数据库
    for (const c of children) {
      let accountId = accountIdByNo.get(c.employeeNo);
      if (!accountId) {
        const found = await client.query('SELECT id FROM accounts WHERE employee_no=$1', [c.employeeNo]);
        if (!found.rowCount) throw new AppError('CHILD_EMPLOYEE_NOT_FOUND', `子女第 ${c.rowNumber} 行：员工工号 ${c.employeeNo} 在文件中与库中均不存在`, 422);
        accountId = found.rows[0].id;
      }
      const existing = await client.query(
        `SELECT id, gender, enabled, disabled_date FROM employee_children
         WHERE employee_id=$1 AND child_name=$2 AND COALESCE(birth_date,'1900-01-01')=COALESCE($3::date,'1900-01-01')`,
        [accountId, c.childName, c.birthDate]
      );
      if (existing.rowCount) {
        const cur = existing.rows[0];
        const same = (cur.gender ?? null) === (c.gender ?? null)
          && cur.enabled === c.enabled
          && ((cur.disabled_date ? toYmd(cur.disabled_date) : null) === (c.disabledDate ?? null));
        if (same) {
          stats.children.unchanged += 1;
        } else {
          await client.query('UPDATE employee_children SET gender=$1,enabled=$2,disabled_date=$3,updated_at=NOW() WHERE id=$4', [c.gender, c.enabled, c.disabledDate ?? null, cur.id]);
          stats.children.updated += 1;
        }
      } else {
        await client.query('INSERT INTO employee_children(employee_id,child_name,gender,birth_date,enabled,disabled_date) VALUES($1,$2,$3,$4,$5,$6)', [accountId, c.childName, c.gender, c.birthDate, c.enabled, c.disabledDate ?? null]);
        stats.children.inserted += 1;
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
const CATEGORY_LABELS = { MANAGEMENT: '管理', DIRECT: '直接员工', INDIRECT: '间接员工' };

export async function previewChanges({ accounts, children }) {
  const result = {
    accounts: { insert: 0, update: 0, unchanged: 0, sample: [] },
    children: { insert: 0, update: 0, unchanged: 0, sample: [] },
    warnings: []
  };

  const employeeNos = [...new Set(accounts.map(a => a.employeeNo))];
  const employeeRows = employeeNos.length
    ? (await query(`SELECT * FROM accounts WHERE employee_no = ANY($1::text[])`, [employeeNos])).rows
    : [];
  const employeeByNo = new Map(employeeRows.map(r => [r.employee_no, r]));

  const userNames = [...new Set(accounts.map(a => a.username || a.employeeNo))];
  const userRows = userNames.length
    ? (await query(`SELECT id, employee_no, username FROM accounts WHERE username = ANY($1::text[])`, [userNames])).rows
    : [];
  const userByName = new Map(userRows.map(r => [r.username, r]));

  for (const a of accounts) {
    const cur = employeeByNo.get(a.employeeNo);
    if (!cur) {
      if (a.standalone) {
        result.accounts.insert += 1;
        pushSample(result.accounts, `+ 新增账号 ${a.employeeNo}（角色 ${a.roleCode || 'EMPLOYEE'}，自动补齐基础资料）`);
        const used = userByName.get(a.username || a.employeeNo);
        if (used) result.warnings.push(`账号「${a.username || a.employeeNo}」用户名已被占用，导入会失败`);
        continue;
      }
      result.accounts.insert += 1;
      pushSample(result.accounts, `+ 新增账号 ${a.employeeNo} ${a.name}（用户名 ${a.username || a.employeeNo}，角色 ${a.roleCode || 'EMPLOYEE'}）`);
      const used = userByName.get(a.username || a.employeeNo);
      if (used) result.warnings.push(`账号「${a.username || a.employeeNo}」（第 ${a.rowNumber} 行）用户名已被其他账号占用，导入会失败`);
      if (!a.hireDate) result.warnings.push(`账号 ${a.employeeNo}（第 ${a.rowNumber} 行）缺少入职日期且库中不存在，导入会失败`);
      continue;
    }
    if (a.standalone && cur.role_code !== 'EMPLOYEE') {
      result.accounts.unchanged += 1;
      continue;
    }
    const username = a.username || cur.username;
    const roleCode = a.roleCode || cur.role_code;
    const category = a.employeeCategory ?? cur.employee_category ?? 'DIRECT';
    const hireDate = a.hireDate ?? cur.hire_date;
    const diff = [];
    if (cur.name !== a.name) diff.push(`姓名 ${cur.name}→${a.name}`);
    if (cur.gender !== a.gender) diff.push(`性别 ${cur.gender}→${a.gender}`);
    if ((cur.department ?? null) !== (a.department ?? null)) diff.push(`部门 ${cur.department ?? '(空)'}→${a.department ?? '(空)'}`);
    if ((cur.employee_category ?? null) !== category) diff.push(`员工属性 ${CATEGORY_LABELS[cur.employee_category] ?? cur.employee_category ?? '(空)'}→${CATEGORY_LABELS[category] ?? category}`);
    if (cur.hire_date && toYmd(cur.hire_date) !== (hireDate ? toYmd(hireDate) : null)) diff.push(`入职日期 ${toYmd(cur.hire_date)}→${hireDate ? toYmd(hireDate) : '(空)'}`);
    if ((cur.leave_date ? toYmd(cur.leave_date) : null) !== (a.leaveDate ?? null)) diff.push(`离职日期 ${cur.leave_date ? toYmd(cur.leave_date) : '(空)'}→${a.leaveDate ?? '(空)'}`);
    if (cur.employment_status !== a.employmentStatus) diff.push(`状态 ${cur.employment_status}→${a.employmentStatus}`);
    if (cur.enabled !== a.enabled) diff.push(`启用 ${cur.enabled}→${a.enabled}`);
    if (cur.username !== username) diff.push(`用户名 ${cur.username}→${username}`);
    if (cur.role_code !== roleCode) diff.push(`角色 ${cur.role_code}→${roleCode}`);
    const used = userByName.get(username);
    if (used && used.id !== cur.id) result.warnings.push(`账号「${username}」（第 ${a.rowNumber} 行）用户名已被其他账号占用，导入会失败`);
    if (diff.length) {
      result.accounts.update += 1;
      pushSample(result.accounts, `~ 更新账号 ${a.employeeNo} ${a.name}｜${diff.join('，')}`);
    } else {
      result.accounts.unchanged += 1;
    }
  }

  const childRows = employeeNos.length
    ? (await query(`
        SELECT a.employee_no, c.child_name, c.gender, c.birth_date, c.enabled, c.disabled_date
        FROM employee_children c JOIN accounts a ON a.id = c.employee_id
        WHERE a.employee_no = ANY($1::text[])`, [employeeNos])).rows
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
    if ((cur.gender ?? null) !== (c.gender ?? null)) diff.push(`性别 ${cur.gender ?? '(空)'}→${c.gender ?? '(空)'}`);
    if (cur.enabled !== c.enabled) diff.push(`启用 ${cur.enabled}→${c.enabled}`);
    if ((cur.disabled_date ? toYmd(cur.disabled_date) : null) !== (c.disabledDate ?? null)) diff.push(`失效日 ${cur.disabled_date ? toYmd(cur.disabled_date) : '(空)'}→${c.disabledDate ?? '(空)'}`);
    if (diff.length) {
      result.children.update += 1;
      pushSample(result.children, `~ 更新子女 ${c.employeeNo} / ${c.childName}｜${diff.join('，')}`);
    } else {
      result.children.unchanged += 1;
    }
  }
  for (const c of children) {
    if (!employeeByNo.has(c.employeeNo) && !accounts.some(a => a.employeeNo === c.employeeNo)) {
      result.warnings.push(`子女第 ${c.rowNumber} 行：员工工号 ${c.employeeNo} 在文件中与库中均不存在，导入会失败`);
    }
  }
  return result;
}

export async function inspectAndParse(filePath, options = {}) {
  const sheets = await readWorkbook(filePath, { sheetNames: options.sheetNames });
  return { sheets, parsed: parseMasterData(sheets, options) };
}

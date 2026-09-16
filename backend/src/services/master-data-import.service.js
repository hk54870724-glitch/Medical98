import { withTransaction } from '../db/pool.js';
import { AppError } from '../utils/http.js';
import { hashPassword } from '../utils/password.js';
import { normalizeDateValue, readWorkbook } from '../utils/xlsx.js';

// ============ 表头别名（中英文/常见导出变体） ============
export const COLUMN_ALIASES = {
  employees: {
    employeeNo: ['工号', '员工工号', '员工编号', '人员编号', '工号代码', '员工号', '员工编码', '编号', 'employeeno', 'employee_no'],
    name: ['姓名', '员工姓名', '名字', 'name'],
    gender: ['性别', 'gender'],
    department: ['部门', '所属部门', '部门名称', '科室', 'department'],
    hireDate: ['入职日期', '入职时间', '入职', '到岗日期', 'hiredate', 'hire_date'],
    leaveDate: ['离职日期', '离职时间', '离职', 'leavedate', 'leave_date'],
    employmentStatus: ['状态', '员工状态', '用工状态', '在职状态', 'employmentstatus', 'employment_status'],
    enabled: ['启用', '是否启用', '是否有效', 'enabled']
  },
  children: {
    employeeNo: ['工号', '员工工号', '员工编号', '人员编号', '家长工号', '员工号', '编号', 'employeeno', 'employee_no'],
    childName: ['子女姓名', '子女', '孩子姓名', '姓名', 'childname', 'child_name'],
    gender: ['性别', 'gender'],
    birthDate: ['出生日期', '生日', '出生年月日', '出生年月', 'birthdate', 'birth_date'],
    enabled: ['启用', '是否启用', 'enabled']
  },
  users: {
    username: ['用户名', '账号', '登录名', '登录账号', '工号', '员工工号', 'username'],
    roleCode: ['角色', '角色编码', '用户角色', 'rolecode', 'role_code', 'role'],
    password: ['初始密码', '密码', 'password'],
    enabled: ['启用', '是否启用', 'enabled']
  }
};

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
  // Sheet 名无法判断时，用表头特征兜底：含“子女姓名”视为子女表；含“用户名/账号”视为账号表；含“姓名”视为员工表
  const headers = (rows ?? []).slice(0, 10).map(r => r.map(normalizeHeader).join(','));
  const joined = headers.join('|');
  if (joined.includes('子女姓名') || joined.includes('孩子姓名')) return 'children';
  if (joined.includes('用户名') || joined.includes('登录名') || joined.includes('账号')) return 'users';
  if (joined.includes('姓名')) return 'employees';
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

  const empSheet = byKind.employees;
  if (!empSheet && !byKind.children && !byKind.users) {
    return {
      employees, children, users, warnings, sheetInfo,
      errors: [{ sheet: '-', row: 0, message: '未找到可导入的数据 Sheet（Sheet 名需包含“员工/职工/人员”“子女”“账号”等关键字，或用 --sheets 显式指定）' }],
      headerRows: {}
    };
  }
  if (!empSheet) warnings.push('未提供员工 Sheet：不会新增/更新员工，仅按工号匹配库中已有员工处理子女与账号');

  const headerRows = {};
  const nested = { employees: [], children: [], users: [] };

  for (const kind of ['employees', 'children', 'users']) {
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

  // ---- 员工行 ----
  const seenEmployeeNos = new Set();
  for (const item of nested.employees) {
    const employeeNo = item.pick('employeeNo');
    const name = item.pick('name');
    const genderRaw = normalizeGender(item.pick('gender'));
    const hireDate = normalizeDateValue(item.pick('hireDate'));
    const leaveDateRaw = item.pick('leaveDate');
    const leaveDate = leaveDateRaw ? normalizeDateValue(leaveDateRaw) : '';
    const status = normalizeStatus(item.pick('employmentStatus'));
    const enabled = normalizeEnabled(item.pick('enabled'));
    const department = item.pick('department') || null;
    const fail = message => errors.push({ sheet: headerRows.employees.sheet, row: item.rowNumber, message });

    if (!employeeNo) fail('缺少工号');
    if (!name) fail('缺少姓名');
    if (genderRaw === '' || genderRaw === 'INVALID') fail(`性别无法识别：${item.pick('gender') || '(空)'}`);
    if (!hireDate) fail(`入职日期缺失或无法识别：${item.pick('hireDate') || '(空)'}`);
    if (leaveDateRaw && !leaveDate) fail(`离职日期无法识别：${leaveDateRaw}`);
    if (status === 'INVALID') fail(`员工状态无法识别：${item.pick('employmentStatus')}`);
    if (hireDate && leaveDate && leaveDate < hireDate) fail(`离职日期(${leaveDate})早于入职日期(${hireDate})`);
    if (employeeNo && seenEmployeeNos.has(employeeNo)) fail(`工号在文件中重复：${employeeNo}`);
    if (employeeNo) seenEmployeeNos.add(employeeNo);
    if (department && department.includes('退休') && status === 'ACTIVE') {
      warnings.push(`第 ${item.rowNumber} 行（工号 ${employeeNo}）部门为“${department}”但状态为在职，请确认是否应为退休`);
    }
    if (errors.some(e => e.row === item.rowNumber && e.sheet === headerRows.employees.sheet)) continue;
    employees.push({ rowNumber: item.rowNumber, employeeNo, name, gender: genderRaw, department, hireDate, leaveDate: leaveDate || null, employmentStatus: status, enabled });
  }

  // ---- 子女行 ----
  for (const item of nested.children) {
    const employeeNo = item.pick('employeeNo');
    const childName = item.pick('childName');
    const genderRaw = item.pick('gender') ? normalizeGender(item.pick('gender')) : '';
    const birthDateRaw = item.pick('birthDate');
    const birthDate = birthDateRaw ? normalizeDateValue(birthDateRaw) : '';
    const enabled = normalizeEnabled(item.pick('enabled'));
    const fail = message => errors.push({ sheet: headerRows.children.sheet, row: item.rowNumber, message });

    if (!employeeNo) fail('缺少员工工号');
    if (!childName) fail('缺少子女姓名');
    if (genderRaw === 'INVALID') fail(`子女性别无法识别：${item.pick('gender')}`);
    if (birthDateRaw && !birthDate) fail(`出生日期无法识别：${birthDateRaw}`);
    if (errors.some(e => e.row === item.rowNumber && e.sheet === headerRows.children.sheet)) continue;
    children.push({ rowNumber: item.rowNumber, employeeNo, childName, gender: genderRaw || null, birthDate: birthDate || null, enabled });
  }

  // ---- 账号行（可选；未提供时按“全部员工自动建号”处理） ----
  for (const item of nested.users) {
    const username = item.pick('username');
    const roleCode = (item.pick('roleCode') || 'EMPLOYEE').toUpperCase();
    const password = item.pick('password') || null;
    const enabled = normalizeEnabled(item.pick('enabled'));
    const fail = message => errors.push({ sheet: headerRows.users.sheet, row: item.rowNumber, message });

    if (!username) fail('缺少用户名/工号');
    if (!ROLE_CODES.includes(roleCode)) fail(`角色无效：${item.pick('roleCode')}（可选 EMPLOYEE/HR/FINANCE/ADMIN）`);
    if (errors.some(e => e.row === item.rowNumber && e.sheet === headerRows.users.sheet)) continue;
    users.push({ rowNumber: item.rowNumber, username, roleCode, password, enabled });
  }

  // 账号表里若出现文件中不存在的工号，仅提示（可能是库中已有员工）
  for (const u of users) {
    if (u.roleCode === 'EMPLOYEE' && !seenEmployeeNos.has(u.username)) {
      warnings.push(`账号「${u.username}」（第 ${u.rowNumber} 行）未出现在员工 Sheet 中，将按库中已有工号匹配`);
    }
  }

  return { employees, children, users, errors, warnings, sheetInfo, headerRows };
}

function labelOf(kind) {
  return { employees: '员工', children: '子女', users: '账号' }[kind] ?? kind;
}

function requiredHint(kind) {
  return { employees: '“工号”和“姓名”', children: '“工号”和“子女姓名”', users: '“用户名/工号”' }[kind] ?? '关键列';
}

// 统一初始密码校验（与账号管理保持一致）
export function assertPasswordPolicy(password) {
  const text = String(password ?? '');
  if (text.length < 8) throw new AppError('PASSWORD_TOO_SHORT', '初始密码至少8位，且必须同时包含大写字母、小写字母和数字', 422);
  if (!/[A-Z]/.test(text) || !/[a-z]/.test(text) || !/\d/.test(text)) throw new AppError('PASSWORD_COMPLEXITY', '初始密码必须同时包含大写字母、小写字母和数字', 422);
  if (Buffer.byteLength(text, 'utf8') > 72) throw new AppError('PASSWORD_TOO_LONG', '初始密码不能超过72字节', 422);
  return text;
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
      users: { inserted: 0, updated: 0, skipped: 0 }
    };

    // 1) 员工：按工号 upsert
    const employeeIdByNo = new Map();
    for (const e of employees) {
      const existing = await client.query('SELECT id FROM employees WHERE employee_no=$1', [e.employeeNo]);
      if (existing.rowCount) {
        const id = existing.rows[0].id;
        await client.query(
          `UPDATE employees SET name=$1,gender=$2,department=$3,hire_date=$4,leave_date=$5,employment_status=$6,enabled=$7,updated_at=NOW() WHERE id=$8`,
          [e.name, e.gender, e.department, e.hireDate, e.leaveDate, e.employmentStatus, e.enabled, id]
        );
        employeeIdByNo.set(e.employeeNo, id);
        stats.employees.updated += 1;
      } else {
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
        await client.query('UPDATE employee_children SET gender=$1,enabled=$2,updated_at=NOW() WHERE id=$3', [c.gender, c.enabled, existing.rows[0].id]);
        stats.children.updated += 1;
      } else {
        await client.query('INSERT INTO employee_children(employee_id,child_name,gender,birth_date,enabled) VALUES($1,$2,$3,$4,$5)', [employeeId, c.childName, c.gender, c.birthDate, c.enabled]);
        stats.children.inserted += 1;
      }
    }

    // 3) 账号：默认给全部员工按“用户名=工号”建号；账号 Sheet 可覆盖角色/密码/启用
    const userOverrides = new Map(users.map(u => [u.username, u]));
    const targets = [];
    for (const e of employees) {
      const override = userOverrides.get(e.employeeNo);
      targets.push({
        username: e.employeeNo,
        roleCode: override?.roleCode ?? 'EMPLOYEE',
        password: override?.password ?? defaultPassword,
        enabled: override?.enabled ?? e.enabled,
        employeeId: employeeIdByNo.get(e.employeeNo)
      });
      if (override) userOverrides.delete(e.employeeNo);
    }
    for (const u of userOverrides.values()) {
      const found = await client.query('SELECT id FROM employees WHERE employee_no=$1', [u.username]);
      targets.push({ username: u.username, roleCode: u.roleCode, password: u.password ?? defaultPassword, enabled: u.enabled, employeeId: found.rows[0]?.id ?? null });
    }

    for (const t of targets) {
      const existing = await client.query('SELECT id,role_code FROM users WHERE username=$1', [t.username]);
      if (existing.rowCount) {
        // 已存在的管理类账号（非员工账号）不覆盖，避免误改管理员权限
        if (existing.rows[0].role_code !== 'EMPLOYEE') { stats.users.skipped += 1; continue; }
        const passwordHash = resetPasswords ? await hashOnce(t.password) : null;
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

// CLI/上层便捷入口：读文件 → 解析 → 校验
export async function inspectAndParse(filePath, options = {}) {
  const sheets = await readWorkbook(filePath, { sheetNames: options.sheetNames });
  return { sheets, parsed: parseMasterData(sheets, options) };
}

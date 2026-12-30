import { env } from '../config/env.js';
import { withTransaction, query } from '../db/pool.js';
import { hashPassword, validatePasswordPolicy } from '../utils/password.js';
import { AppError } from '../utils/http.js';
import { parseCsv } from '../utils/csv.js';
import { childDisableStatus, parseYmd } from '../utils/business.js';

// 本地时区当天日期 YYYY-MM-DD（与前端展示的“待停用/停用”判定口径一致）
function localYmd(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function withChildStatus(row) {
  return { ...row, disabled_date: row.disabled_date ?? null, status: childDisableStatus(row, localYmd()) };
}

// 员工 CSV 可能来自 Windows 导出（GBK）或 UTF-8。UTF-8 严格解码失败时回退 GBK，
// 避免中文乱码导致字段头（工号/姓名等）无法匹配。
export function decodeCsvBuffer(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
    return buffer.toString('utf8').replace(/^\uFEFF/, '');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('gbk').decode(buffer);
  }
}

export async function listYears() { return (await query(`SELECT * FROM reimbursement_years ORDER BY year_no DESC`)).rows; }
export async function initializeYear(user, {sourceYearId,targetYear}) {
  return withTransaction(async client=>{
    const existing=await client.query(`SELECT 1 FROM reimbursement_years WHERE year_no=$1`,[targetYear]);
    if(existing.rowCount) throw new AppError('YEAR_ALREADY_EXISTS','目标年度账套已存在',409);
    const src=(await client.query(`SELECT * FROM reimbursement_years WHERE id=$1`,[sourceYearId])).rows[0];
    if(!src) throw new AppError('YEAR_NOT_FOUND','来源账套不存在',404);
    const r=await client.query(`INSERT INTO reimbursement_years(year_no,annual_limit,invoice_start_date,invoice_end_date,allow_backfill,male_child_year_rule,female_child_year_rule,status,is_default,initialized_from_year_id,remark,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,'DRAFT',false,$8,$9,$10) RETURNING *`,[targetYear,src.annual_limit,`${targetYear}-01-01`,`${targetYear}-12-31`,src.allow_backfill,src.male_child_year_rule,src.female_child_year_rule,src.id,`从${src.year_no}年度账套初始化`,user.id]);
    await client.query(`INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json) VALUES($1,'YEAR','INITIALIZE','YEAR',$2,$3::jsonb)`,[user.id,String(r.rows[0].id),JSON.stringify({sourceYearId,targetYear})]);
    return r.rows[0];
  });
}
export async function updateYear(user,id,payload){
  return withTransaction(async client=>{
    const current=(await client.query(`SELECT * FROM reimbursement_years WHERE id=$1 FOR UPDATE`,[id])).rows[0];
    if(!current) throw new AppError('YEAR_NOT_FOUND','账套不存在',404);
    const r=await client.query(`UPDATE reimbursement_years SET annual_limit=$1, invoice_start_date=$2, invoice_end_date=$3, allow_backfill=$4, male_child_year_rule=$5, female_child_year_rule=$6, remark=$7, updated_by=$8, updated_at=NOW() WHERE id=$9 RETURNING *`,[payload.annualLimit,payload.invoiceStartDate,payload.invoiceEndDate,payload.allowBackfill,payload.maleChildYearRule||current.male_child_year_rule,payload.femaleChildYearRule||current.female_child_year_rule,payload.remark||null,user.id,id]);
    await client.query(`INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json) VALUES($1,'YEAR','UPDATE','YEAR',$2,$3::jsonb)`,[user.id,String(id),JSON.stringify({before:current,after:r.rows[0]})]);
    return r.rows[0];
  });
}
export async function deleteYear(user,id){ return withTransaction(async client=>{
  const current=(await client.query(`SELECT * FROM reimbursement_years WHERE id=$1 FOR UPDATE`,[id])).rows[0];
  if(!current) throw new AppError('YEAR_NOT_FOUND','账套不存在',404);
  const business=(await client.query(`SELECT
    (SELECT COUNT(*) FROM reimbursement_applications WHERE year_id=$1)::int AS applications,
    (SELECT COUNT(*) FROM employee_year_quota WHERE year_id=$1)::int AS quotas`,[id])).rows[0];
  if(Number(business.applications)>0) throw new AppError('YEAR_HAS_BUSINESS_DATA','该年度账套已存在报销业务数据，不能删除',409,business);
  if(current.is_default) throw new AppError('DEFAULT_YEAR_CANNOT_DELETE','当前默认账套不能删除，请先设置其他年度为默认',409);
  if(Number(business.quotas)>0) await client.query(`DELETE FROM employee_year_quota WHERE year_id=$1`,[id]);
  await client.query(`DELETE FROM reimbursement_years WHERE id=$1`,[id]);
  await client.query(`INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json) VALUES($1,'YEAR','DELETE','YEAR',$2,$3::jsonb)`,[user.id,String(id),JSON.stringify({yearNo:current.year_no})]);
  return {id,yearNo:current.year_no};
 }); }
export async function setYearStatus(user,id,status){ return withTransaction(async client=>{ if(status==='ACTIVE') await client.query(`UPDATE reimbursement_years SET is_default=false WHERE is_default=true`); const r=await client.query(`UPDATE reimbursement_years SET status=$1, is_default=$2, updated_by=$3, updated_at=NOW() WHERE id=$4 RETURNING *`,[status,status==='ACTIVE',user.id,id]); if(!r.rowCount) throw new AppError('YEAR_NOT_FOUND','账套不存在',404); await client.query(`INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json) VALUES($1,'YEAR',$2,'YEAR',$3,$4::jsonb)`,[user.id,status==='ACTIVE'?'ACTIVATE':'CLOSE',String(id),JSON.stringify({status})]); return r.rows[0]; }); }
export async function listCategories(){ const r=await query(`SELECT c.*,COALESCE(json_agg(json_build_object('id',t.id,'code',t.code,'name',t.name,'reimbursementRate',t.reimbursement_rate) ORDER BY t.sort_no,t.id) FILTER(WHERE t.id IS NOT NULL),'[]') AS types FROM reimbursement_categories c LEFT JOIN reimbursement_types t ON t.category_id=c.id AND t.enabled=true WHERE c.enabled=true GROUP BY c.id ORDER BY c.sort_no,c.id`); return r.rows; }
export async function createCategory(user,p){ return withTransaction(async c=>{ const r=await c.query(`INSERT INTO reimbursement_categories(code,name,sort_no) VALUES($1,$2,$3) RETURNING *`,[p.code,p.name,p.sortNo||0]); await c.query(`INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json) VALUES($1,'RULE','CREATE','CATEGORY',$2,$3::jsonb)`,[user.id,String(r.rows[0].id),JSON.stringify(p)]); return r.rows[0];}); }
export async function updateCategory(user,id,p){ const r=await query(`UPDATE reimbursement_categories SET name=$1,sort_no=$2,enabled=$3,updated_at=NOW() WHERE id=$4 RETURNING *`,[p.name,p.sortNo||0,p.enabled!==false,id]); if(!r.rowCount) throw new AppError('CATEGORY_NOT_FOUND','分类不存在',404); return r.rows[0]; }
export async function deleteCategory(user,id){ const r=await query(`UPDATE reimbursement_categories SET enabled=false,updated_at=NOW() WHERE id=$1 RETURNING *`,[id]); if(!r.rowCount) throw new AppError('CATEGORY_NOT_FOUND','分类不存在',404); return r.rows[0]; }
export async function createType(user,p){
  if(!Number.isInteger(Number(p.categoryId)) || Number(p.categoryId)<=0) throw new AppError('CATEGORY_REQUIRED','请选择报销分类',422);
  if(!String(p.code||'').trim()) throw new AppError('TYPE_CODE_REQUIRED','报销类型编码不能为空',422);
  if(!String(p.name||'').trim()) throw new AppError('TYPE_NAME_REQUIRED','报销类型名称不能为空',422);
  const rate=Number(p.reimbursementRate); if(!Number.isFinite(rate)||rate<=0||rate>1) throw new AppError('TYPE_RATE_INVALID','报销比例必须大于0且不超过1，例如80%请填写0.8',422);
  try { const r=await query(`INSERT INTO reimbursement_types(category_id,code,name,reimbursement_rate,sort_no) VALUES($1,$2,$3,$4,$5) RETURNING *`,[Number(p.categoryId),String(p.code).trim(),String(p.name).trim(),rate,p.sortNo||0]); return r.rows[0]; } catch(e){ if(e?.code==='23505') throw new AppError('TYPE_CODE_DUPLICATE',`该分类下的报销类型编码“${String(p.code).trim()}”已存在，请更换编码`,409); throw e; } }
export async function updateType(user,id,p){ const r=await query(`UPDATE reimbursement_types SET name=$1,reimbursement_rate=$2,sort_no=$3,enabled=$4,updated_at=NOW() WHERE id=$5 RETURNING *`,[p.name,p.reimbursementRate,p.sortNo||0,p.enabled!==false,id]); if(!r.rowCount) throw new AppError('TYPE_NOT_FOUND','报销类型不存在',404); return r.rows[0]; }
export async function deleteType(user,id){ const r=await query(`UPDATE reimbursement_types SET enabled=false,updated_at=NOW() WHERE id=$1 RETURNING *`,[id]); if(!r.rowCount) throw new AppError('TYPE_NOT_FOUND','报销类型不存在',404); return r.rows[0]; }

const EMPLOYEE_CATEGORY_CODES = new Set(['MANAGEMENT', 'DIRECT', 'INDIRECT']);
const EMPLOYEE_CATEGORY_ZH = { '管理': 'MANAGEMENT', '直接员工': 'DIRECT', '间接员工': 'INDIRECT' };
const ACCOUNT_ROLES = ['EMPLOYEE', 'HR', 'FINANCE', 'ADMIN'];
const EMPLOYMENT_STATUSES = ['ACTIVE', 'RESIGNED', 'RETIRED'];
const USERNAME_RE = /^[A-Za-z0-9_.-]{2,50}$/;

// 统一解析员工属性：支持英文编码、中文名称与空值默认值，非法值直接拒绝。
export function normalizeEmployeeCategory(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 'DIRECT';
  const upper = raw.toUpperCase();
  if (EMPLOYEE_CATEGORY_CODES.has(upper)) return upper;
  if (EMPLOYEE_CATEGORY_ZH[raw]) return EMPLOYEE_CATEGORY_ZH[raw];
  throw new AppError('INVALID_EMPLOYEE_CATEGORY', '员工属性必须为管理、直接员工或间接员工', 422);
}

function normalizeAccountRole(value) {
  const role = String(value ?? '').trim().toUpperCase();
  if (!ACCOUNT_ROLES.includes(role)) throw new AppError('ROLE_INVALID', '请选择有效的用户角色', 422);
  return role;
}

function normalizeEmploymentStatus(value, fallback = 'ACTIVE') {
  const status = String(value ?? '').trim().toUpperCase();
  if (!status) return fallback;
  if (!EMPLOYMENT_STATUSES.includes(status)) throw new AppError('EMPLOYMENT_STATUS_INVALID', '请选择有效的员工状态', 422);
  return status;
}

function normalizeAccountFields(p = {}, { forCreate }) {
  const employeeNo = String(p.employeeNo ?? '').trim();
  if (!employeeNo) throw new AppError('EMPLOYEE_NO_REQUIRED', '工号不能为空', 422);
  if (employeeNo.length > 50) throw new AppError('EMPLOYEE_NO_TOO_LONG', '工号长度不能超过50位', 422);
  const name = String(p.name ?? '').trim();
  if (!name) throw new AppError('NAME_REQUIRED', '姓名不能为空', 422);
  const gender = String(p.gender ?? '').trim().toUpperCase();
  if (!['M', 'F'].includes(gender)) throw new AppError('GENDER_INVALID', '请选择性别', 422);
  const hireDate = parseYmd(String(p.hireDate ?? '').trim(), '入职日期');
  const leaveRaw = String(p.leaveDate ?? '').trim();
  const leaveDate = leaveRaw ? parseYmd(leaveRaw, '离职日期') : null;
  if (leaveDate && leaveDate < hireDate) throw new AppError('LEAVE_BEFORE_HIRE', '离职日期不能早于入职日期', 422);
  const department = String(p.department ?? '').trim() || null;
  const employeeCategory = normalizeEmployeeCategory(p.employeeCategory);
  const roleCode = normalizeAccountRole(p.roleCode ?? 'EMPLOYEE');
  const employmentStatus = normalizeEmploymentStatus(p.employmentStatus, 'ACTIVE');
  const username = String(p.username ?? '').trim() || employeeNo;
  if (!USERNAME_RE.test(username)) throw new AppError('USERNAME_INVALID', '用户名只能包含字母、数字、下划线、点或短横线，长度2-50位', 422);
  const enabled = p.enabled === undefined ? true : p.enabled !== false && p.enabled !== 'false' && p.enabled !== 0 && p.enabled !== '0';
  if (forCreate) {
    const password = String(p.password ?? '');
    if (!password) throw new AppError('PASSWORD_REQUIRED', '初始密码不能为空', 422);
    validatePasswordPolicy(password, { label: '密码' });
    return { employeeNo, name, gender, department, employeeCategory, hireDate, leaveDate, employmentStatus, enabled, username, roleCode, password };
  }
  return { employeeNo, name, gender, department, employeeCategory, hireDate, leaveDate, employmentStatus, enabled, username, roleCode };
}

// 解析并校验子女数组（创建/更新账号时一并维护）；停用子女必须提供合法停用起始日期
function normalizeChildrenInput(children, { existingById = null } = {}) {
  if (children === undefined || children === null) return null;
  if (!Array.isArray(children)) throw new AppError('CHILDREN_INVALID', '子女信息格式不正确', 422);
  return children.map((c, idx) => {
    const childName = String(c?.childName ?? c?.child_name ?? '').trim();
    if (!childName) throw new AppError('CHILD_NAME_REQUIRED', `第${idx + 1}行子女姓名不能为空`, 422);
    const genderRaw = String(c?.gender ?? '').trim().toUpperCase();
    const gender = genderRaw || null;
    if (gender && !['M', 'F'].includes(gender)) throw new AppError('CHILD_GENDER_INVALID', `第${idx + 1}行子女性别无效`, 422);
    const birthRaw = String(c?.birthDate ?? c?.birth_date ?? '').trim();
    const birthDate = birthRaw ? parseYmd(birthRaw, `第${idx + 1}行子女出生日期`) : null;
    const rawEnabled = c?.enabled !== undefined ? c.enabled : (c?.disabled !== undefined ? !c.disabled : true);
    const enabled = !(rawEnabled === false || rawEnabled === 'false' || rawEnabled === 0 || rawEnabled === '0');
    const disabledRaw = String(c?.disabledDate ?? c?.disabled_date ?? '').trim();
    let disabledDate = disabledRaw ? parseYmd(disabledRaw, `第${idx + 1}行子女停用起始日期`) : null;
    if (!enabled) {
      const existing = existingById && c?.id ? existingById.get(Number(c.id)) : null;
      // 新停用或新子女停用必须指定起始日期；历史上已停用且无日期的子女保持原样
      if (!disabledDate && (!existing || existing.enabled)) {
        throw new AppError('DISABLE_DATE_REQUIRED', `第${idx + 1}行子女“${childName}”已停用，请选择停用起始日期`, 422);
      }
      if (!disabledDate && existing) disabledDate = existing.disabled_date ?? null;
    } else {
      disabledDate = null;
    }
    const idRaw = c?.id;
    const id = idRaw === undefined || idRaw === null || idRaw === '' ? null : Number(idRaw);
    if (id !== null && (!Number.isInteger(id) || id <= 0)) throw new AppError('CHILD_ID_INVALID', '子女ID无效', 422);
    return { id, childName, gender, birthDate, enabled, disabledDate };
  });
}

// 统一账号管理：列表（账号 + 员工资料 + 子女人数聚合）
export async function listAccounts({ keyword, roleCode, enabled, employmentStatus, activeOnly = false, page = 1, pageSize = 20 } = {}) {
  const params = [];
  const where = [];
  if (keyword !== undefined && keyword !== null && String(keyword).trim()) {
    params.push(`%${String(keyword).trim()}%`);
    where.push(`(a.employee_no ILIKE $${params.length} OR a.name ILIKE $${params.length} OR a.username ILIKE $${params.length} OR COALESCE(a.department,'') ILIKE $${params.length})`);
  }
  if (roleCode !== undefined && roleCode !== null && String(roleCode).trim()) {
    const role = String(roleCode).trim().toUpperCase();
    if (!ACCOUNT_ROLES.includes(role)) throw new AppError('ROLE_INVALID', '请选择有效的用户角色', 422);
    params.push(role);
    where.push(`a.role_code = $${params.length}`);
  }
  if (enabled !== undefined && enabled !== null && String(enabled).trim() !== '') {
    const raw = String(enabled).trim().toLowerCase();
    if (!['true', 'false', '1', '0'].includes(raw)) throw new AppError('ENABLED_FILTER_INVALID', '账号状态筛选值无效', 422);
    params.push(['true', '1'].includes(raw));
    where.push(`a.enabled = $${params.length}`);
  }
  if (employmentStatus !== undefined && employmentStatus !== null && String(employmentStatus).trim()) {
    const status = String(employmentStatus).trim().toUpperCase();
    if (!EMPLOYMENT_STATUSES.includes(status)) throw new AppError('EMPLOYMENT_STATUS_INVALID', '员工状态筛选值无效', 422);
    params.push(status);
    where.push(`a.employment_status = $${params.length}`);
  }
  if (['true', '1', true].includes(activeOnly)) {
    where.push(`a.enabled = true AND a.employment_status = 'ACTIVE'`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const count = await query(`SELECT COUNT(*)::int AS total FROM accounts a ${w}`, params);
  const size = Math.min(Math.max(Number(pageSize) || 20, 1), 200);
  const current = Math.max(Number(page) || 1, 1);
  params.push(size, (current - 1) * size);
  const r = await query(
    `SELECT a.id, a.employee_no, a.name, a.gender, a.department, a.employee_category,
            a.hire_date, a.leave_date, a.employment_status, a.enabled,
            a.username, a.role_code, a.must_change_password, a.last_login_at,
            a.created_at, a.updated_at,
            COALESCE(c.child_count, 0)::int AS child_count
     FROM accounts a
     LEFT JOIN (
       SELECT employee_id, COUNT(*)::int AS child_count
       FROM employee_children GROUP BY employee_id
     ) c ON c.employee_id = a.id
     ${w}
     ORDER BY a.employee_no
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const total = count.rows[0].total;
  return { items: r.rows, page: current, pageSize: size, total, totalPages: Math.ceil(total / size) };
}

// 事务内读取账号 + 子女（避免事务未提交时用连接池查不到新数据）
async function fetchAccount(client, id) {
  const r = await client.query(`SELECT * FROM accounts WHERE id=$1`, [id]);
  if (!r.rowCount) throw new AppError('ACCOUNT_NOT_FOUND', '账号不存在', 404);
  const childrenRows = (await client.query(`SELECT * FROM employee_children WHERE employee_id=$1 ORDER BY id`, [id])).rows;
  return { ...r.rows[0], children: childrenRows };
}

export async function getAccount(id) {
  return withTransaction(async client => fetchAccount(client, id));
}

export async function createAccount(user, p = {}) {
  const f = normalizeAccountFields(p, { forCreate: true });
  const children = normalizeChildrenInput(p.children) ?? [];
  return withTransaction(async client => {
    const dupNo = await client.query(`SELECT 1 FROM accounts WHERE employee_no=$1`, [f.employeeNo]);
    if (dupNo.rowCount) throw new AppError('EMPLOYEE_NO_DUPLICATE', `工号“${f.employeeNo}”已存在`, 409);
    const dupUsername = await client.query(`SELECT 1 FROM accounts WHERE username=$1`, [f.username]);
    if (dupUsername.rowCount) throw new AppError('USERNAME_DUPLICATE', `用户名“${f.username}”已存在，请更换用户名`, 409);
    const hash = await hashPassword(f.password);
    const r = await client.query(
      `INSERT INTO accounts(
         employee_no, name, gender, department, employee_category, hire_date, leave_date,
         employment_status, enabled, username, password_hash, role_code, must_change_password
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true)
       RETURNING *`,
      [f.employeeNo, f.name, f.gender, f.department, f.employeeCategory, f.hireDate, f.leaveDate,
        f.employmentStatus, f.enabled, f.username, hash, f.roleCode]
    );
    const account = r.rows[0];
    for (const c of children) {
      await client.query(
        `INSERT INTO employee_children(employee_id, child_name, gender, birth_date, enabled, disabled_date)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [account.id, c.childName, c.gender, c.birthDate, c.enabled, c.disabledDate]
      );
    }
    await client.query(
      `INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json)
       VALUES($1,'ACCOUNT','CREATE','ACCOUNT',$2,$3::jsonb)`,
      [user?.id ?? null, String(account.id), JSON.stringify({ employeeNo: f.employeeNo, username: f.username, roleCode: f.roleCode })]
    );
    return (await fetchAccount(client, account.id));
  });
}

export async function updateAccount(user, id, p = {}) {
  return withTransaction(async client => {
    const cur = (await client.query(`SELECT * FROM accounts WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!cur) throw new AppError('ACCOUNT_NOT_FOUND', '账号不存在', 404);
    const merged = {
      employeeNo: p.employeeNo ?? cur.employee_no,
      name: p.name ?? cur.name,
      gender: p.gender ?? cur.gender,
      department: p.department !== undefined ? p.department : cur.department,
      employeeCategory: p.employeeCategory ?? cur.employee_category,
      hireDate: p.hireDate ?? cur.hire_date,
      leaveDate: p.leaveDate !== undefined ? p.leaveDate : cur.leave_date,
      employmentStatus: p.employmentStatus ?? cur.employment_status,
      enabled: p.enabled !== undefined ? p.enabled : cur.enabled,
      username: p.username !== undefined && String(p.username).trim() ? p.username : cur.username,
      roleCode: p.roleCode ?? cur.role_code
    };
    const f = normalizeAccountFields(merged, { forCreate: false });
    const dupNo = await client.query(`SELECT 1 FROM accounts WHERE employee_no=$1 AND id<>$2`, [f.employeeNo, id]);
    if (dupNo.rowCount) throw new AppError('EMPLOYEE_NO_DUPLICATE', `工号“${f.employeeNo}”已存在`, 409);
    const dupUsername = await client.query(`SELECT 1 FROM accounts WHERE username=$1 AND id<>$2`, [f.username, id]);
    if (dupUsername.rowCount) throw new AppError('USERNAME_DUPLICATE', `用户名“${f.username}”已存在，请更换用户名`, 409);

    // 停用同步员工信息：账号停用时员工状态在职→离职，并同步停用启用中的子女
    let nextStatus = f.employmentStatus;
    if (!f.enabled && nextStatus === 'ACTIVE') nextStatus = 'RESIGNED';

    const existingChildren = (await client.query(`SELECT * FROM employee_children WHERE employee_id=$1 ORDER BY id`, [id])).rows;
    const existingById = new Map(existingChildren.map(c => [Number(c.id), c]));
    const children = normalizeChildrenInput(p.children, { existingById });
    if (children) {
      for (const c of children) {
        if (c.id !== null && !existingById.has(c.id)) throw new AppError('CHILD_NOT_FOUND', '子女不存在或不属于当前账号', 422);
      }
    }

    const r = await client.query(
      `UPDATE accounts
       SET employee_no=$1, name=$2, gender=$3, department=$4, employee_category=$5,
           hire_date=$6, leave_date=$7, employment_status=$8, enabled=$9,
           username=$10, role_code=$11, updated_at=NOW()
       WHERE id=$12 RETURNING *`,
      [f.employeeNo, f.name, f.gender, f.department, f.employeeCategory, f.hireDate, f.leaveDate,
        nextStatus, f.enabled, f.username, f.roleCode, id]
    );

    if (children) {
      for (const c of children) {
        if (c.id !== null) {
          await client.query(
            `UPDATE employee_children
             SET child_name=$1, gender=$2, birth_date=$3, enabled=$4, disabled_date=$5, updated_at=NOW()
             WHERE id=$6 AND employee_id=$7`,
            [c.childName, c.gender, c.birthDate, c.enabled, c.disabledDate, c.id, id]
          );
        } else {
          await client.query(
            `INSERT INTO employee_children(employee_id, child_name, gender, birth_date, enabled, disabled_date)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [id, c.childName, c.gender, c.birthDate, c.enabled, c.disabledDate]
          );
        }
      }
    }

    // 停用账号后强制同步停用其子女（以当天作为停用起始日期，历史发票仍按日期判定）
    if (!f.enabled) {
      await client.query(
        `UPDATE employee_children SET enabled=false, disabled_date=COALESCE(disabled_date, CURRENT_DATE), updated_at=NOW()
         WHERE employee_id=$1 AND enabled=true`,
        [id]
      );
    }

    await client.query(
      `INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json)
       VALUES($1,'ACCOUNT','UPDATE','ACCOUNT',$2,$3::jsonb)`,
      [user?.id ?? null, String(id), JSON.stringify({ employeeNo: f.employeeNo, username: f.username, roleCode: f.roleCode, enabled: f.enabled })]
    );
    return (await fetchAccount(client, id));
  });
}

// 停用账号：统一记录 enabled=false，同时同步员工状态（在职→离职）与子女停用
export async function disableAccount(user, id) {
  return withTransaction(async client => {
    const cur = (await client.query(`SELECT * FROM accounts WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!cur) throw new AppError('ACCOUNT_NOT_FOUND', '账号不存在', 404);
    const r = await client.query(
      `UPDATE accounts
       SET enabled=false,
           employment_status = CASE WHEN employment_status='ACTIVE' THEN 'RESIGNED' ELSE employment_status END,
           updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [id]
    );
    await client.query(
      `UPDATE employee_children SET enabled=false, disabled_date=COALESCE(disabled_date, CURRENT_DATE), updated_at=NOW()
       WHERE employee_id=$1 AND enabled=true`,
      [id]
    );
    await client.query(
      `INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json)
       VALUES($1,'ACCOUNT','DISABLE','ACCOUNT',$2,$3::jsonb)`,
      [user?.id ?? null, String(id), JSON.stringify({ employeeNo: cur.employee_no, username: cur.username })]
    );
    return r.rows[0];
  });
}

export async function enableAccount(user, id) {
  return withTransaction(async client => {
    const cur = (await client.query(`SELECT * FROM accounts WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!cur) throw new AppError('ACCOUNT_NOT_FOUND', '账号不存在', 404);
    const r = await client.query(
      `UPDATE accounts
       SET enabled=true,
           employment_status = CASE WHEN employment_status='RESIGNED' THEN 'ACTIVE' ELSE employment_status END,
           updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [id]
    );
    await client.query(
      `INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json)
       VALUES($1,'ACCOUNT','ENABLE','ACCOUNT',$2,$3::jsonb)`,
      [user?.id ?? null, String(id), JSON.stringify({ employeeNo: cur.employee_no, username: cur.username })]
    );
    return r.rows[0];
  });
}

export async function resetAccountPassword(user, id, p = {}) {
  const password = String(p.password ?? '');
  validatePasswordPolicy(password, { label: '密码' });
  return withTransaction(async client => {
    const r = await client.query(
      `UPDATE accounts SET password_hash=$1, must_change_password=true, updated_at=NOW() WHERE id=$2
       RETURNING id, username, role_code, employee_no, name`,
      [await hashPassword(password), id]
    );
    if (!r.rowCount) throw new AppError('ACCOUNT_NOT_FOUND', '账号不存在', 404);
    await client.query(
      `INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json)
       VALUES($1,'ACCOUNT','RESET_PASSWORD','ACCOUNT',$2,$3::jsonb)`,
      [user?.id ?? null, String(id), JSON.stringify({ username: r.rows[0].username })]
    );
    return r.rows[0];
  });
}

// ===== 子女管理（归属统一 accounts 表；沿用 employee_id 外键列名） =====
export async function listChildren(accountId) {
  const r = await query(`SELECT * FROM employee_children WHERE employee_id=$1 ORDER BY enabled DESC, disabled_date DESC NULLS LAST, id`, [accountId]);
  return r.rows.map(withChildStatus);
}
export async function createChild(accountId, p) {
  const childName = String(p.childName ?? '').trim();
  if (!childName) throw new AppError('CHILD_NAME_REQUIRED', '子女姓名不能为空', 422);
  const birthDate = p.birthDate ? parseYmd(String(p.birthDate).trim(), '出生日期') : null;
  return withChildStatus((await query(`INSERT INTO employee_children(employee_id,child_name,gender,birth_date,enabled) VALUES($1,$2,$3,$4,$5) RETURNING *`, [accountId, childName, p.gender || null, birthDate, p.enabled !== false])).rows[0]);
}
export async function updateChild(id, p) {
  const cur = (await query(`SELECT enabled FROM employee_children WHERE id=$1`, [id])).rows[0];
  if (!cur) throw new AppError('CHILD_NOT_FOUND', '子女不存在', 404);
  const childName = String(p.childName ?? '').trim();
  if (!childName) throw new AppError('CHILD_NAME_REQUIRED', '子女姓名不能为空', 422);
  const birthDate = p.birthDate ? parseYmd(String(p.birthDate).trim(), '出生日期') : null;
  const enabled = p.enabled !== undefined ? p.enabled : cur.enabled;
  const r = await query(`UPDATE employee_children SET child_name=$1,gender=$2,birth_date=$3,enabled=$4,disabled_date=CASE WHEN $4 THEN NULL ELSE disabled_date END,updated_at=NOW() WHERE id=$5 RETURNING *`, [childName, p.gender || null, birthDate, enabled, id]);
  return withChildStatus(r.rows[0]);
}
// 停用子女必须指定停用起始日期：起始日期前（严格早于）的发票仍可申请，起始日期当天及之后不可申请
export async function deleteChild(id, p = {}) {
  const raw = String(p.disabledDate ?? '').trim();
  if (!raw) throw new AppError('DISABLE_DATE_REQUIRED', '请选择停用起始日期', 422);
  const disabledDate = parseYmd(raw, '停用起始日期');
  const r = await query(`UPDATE employee_children SET enabled=false,disabled_date=$2,updated_at=NOW() WHERE id=$1 RETURNING *`, [id, disabledDate]);
  if (!r.rowCount) throw new AppError('CHILD_NOT_FOUND', '子女不存在', 404);
  return withChildStatus(r.rows[0]);
}
export async function enableChild(id) {
  const r = await query(`UPDATE employee_children SET enabled=true,disabled_date=NULL,updated_at=NOW() WHERE id=$1 RETURNING *`, [id]);
  if (!r.rowCount) throw new AppError('CHILD_NOT_FOUND', '子女不存在', 404);
  return withChildStatus(r.rows[0]);
}

export async function getParameters(){const r=await query(`SELECT param_key,param_value,param_type,description FROM system_parameters ORDER BY param_key`); return r.rows;}
export async function updateParameters(user,p){return withTransaction(async c=>{for(const [key,value] of Object.entries(p)){await c.query(`INSERT INTO system_parameters(param_key,param_value,param_type,description) VALUES($1,$2,'STRING','') ON CONFLICT(param_key) DO UPDATE SET param_value=EXCLUDED.param_value,updated_at=NOW()`,[key,String(value)]);} return (await c.query(`SELECT param_key,param_value,param_type,description FROM system_parameters ORDER BY param_key`)).rows;});}

// CSV 员工导入（覆盖更新员工资料并自动补齐账号）：新员工默认用户名=工号、角色=员工、初始密码取 DEFAULT_EMPLOYEE_PASSWORD，首次登录强制改密
export async function importEmployeesFromCsv(user, buffer) {
  const text = decodeCsvBuffer(buffer);
  const rows = parseCsv(text);
  if (!rows.length) throw new AppError('CSV_EMPTY', 'CSV文件为空', 422);
  return withTransaction(async c => {
    let inserted = 0, updated = 0;
    const defaultPassword = env.DEFAULT_EMPLOYEE_PASSWORD;
    validatePasswordPolicy(defaultPassword, { label: '默认初始密码' });
    const defaultHash = await hashPassword(defaultPassword);
    for (const row of rows) {
      const rawCategory = row.employeeCategory ?? row['员工属性'] ?? row['员工类别'] ?? '';
      const p = {
        employeeNo: String(row.employeeNo || row['工号'] || '').trim(),
        name: String(row.name || row['姓名'] || '').trim(),
        gender: String(row.gender || row['性别'] || '').trim().toUpperCase() === '男' ? 'M' : String(row.gender || row['性别'] || '').trim().toUpperCase() === '女' ? 'F' : String(row.gender || row['性别'] || '').trim().toUpperCase(),
        department: String(row.department || row['部门'] || '').trim() || null,
        employeeCategory: String(rawCategory).trim() ? normalizeEmployeeCategory(rawCategory) : 'DIRECT',
        hireDate: parseYmd(String(row.hireDate || row['入职日期'] || '').trim(), '入职日期'),
        leaveDate: String(row.leaveDate || row['离职日期'] || '').trim() || null,
        employmentStatus: String(row.employmentStatus || row['状态'] || 'ACTIVE').trim().toUpperCase()
      };
      if (!p.employeeNo || !p.name || !['M', 'F'].includes(p.gender) || !p.hireDate) {
        throw new AppError('CSV_INVALID_ROW', '存在缺失工号、姓名、性别或入职日期的记录', 422);
      }
      const status = normalizeEmploymentStatus(p.employmentStatus);
      const leaveDate = p.leaveDate ? parseYmd(p.leaveDate, '离职日期') : null;
      if (leaveDate && leaveDate < p.hireDate) throw new AppError('CSV_INVALID_ROW', `工号 ${p.employeeNo} 离职日期早于入职日期`, 422);
      const ex = await c.query(`SELECT id FROM accounts WHERE employee_no=$1`, [p.employeeNo]);
      if (ex.rowCount) {
        await c.query(
          `UPDATE accounts SET name=$1,gender=$2,department=$3,hire_date=$4,leave_date=$5,
             employment_status=$6,employee_category=$7,enabled=true,updated_at=NOW() WHERE id=$8`,
          [p.name, p.gender, p.department, p.hireDate, leaveDate, status, p.employeeCategory, ex.rows[0].id]
        );
        updated++;
      } else {
        const username = p.employeeNo;
        if (!USERNAME_RE.test(username)) throw new AppError('USERNAME_INVALID', `工号“${p.employeeNo}”不能直接作为用户名（仅允许字母、数字、下划线、点、短横线2-50位），请改用Excel主数据导入指定用户名`, 422);
        const dup = await c.query(`SELECT 1 FROM accounts WHERE username=$1`, [username]);
        if (dup.rowCount) throw new AppError('USERNAME_DUPLICATE', `用户名“${username}”已存在，不能为工号 ${p.employeeNo} 自动建号`, 409);
        await c.query(
          `INSERT INTO accounts(employee_no,name,gender,department,employee_category,hire_date,leave_date,employment_status,enabled,username,password_hash,role_code,must_change_password)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10,'EMPLOYEE',true)`,
          [p.employeeNo, p.name, p.gender, p.department, p.employeeCategory, p.hireDate, leaveDate, status, username, defaultHash]
        );
        inserted++;
      }
    }
    await c.query(
      `INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json) VALUES($1,'ACCOUNT','IMPORT_CSV','BATCH',$2,$3::jsonb)`,
      [user?.id ?? null, String(Date.now()), JSON.stringify({ total: rows.length, inserted, updated })]
    );
    return { total: rows.length, inserted, updated, failed: 0 };
  });
}

// 供其他模块复用：按员工号模糊搜索启用账号
export async function searchActiveAccounts(keyword, limit = 30) {
  const params = [];
  let where = `WHERE enabled = true`;
  if (keyword && String(keyword).trim()) {
    params.push(`%${String(keyword).trim()}%`);
    where += ` AND (employee_no ILIKE $1 OR name ILIKE $1 OR username ILIKE $1)`;
  }
  params.push(limit);
  return (await query(`SELECT * FROM accounts ${where} ORDER BY employee_no LIMIT $${params.length}`, params)).rows;
}

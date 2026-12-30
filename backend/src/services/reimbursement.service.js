import { withTransaction } from '../db/pool.js';
import { AppError } from '../utils/http.js';
import { calcReimbursementAmount, canSubmitForOthers, childDisableStatus, childUsableForInvoice, childYearAllowed, diffFields, isWithinDateRange, validateSelfPaidAgainstTotal } from '../utils/business.js';
import {
  getDefaultYear, getYear, getEmployee, getEmployeeByNo, searchEmployees, getChildren, getChildrenByName, getRateType,
  ensureQuotaRow, getQuotaUsed, insertApplication, insertDetail, registerInvoice, refreshApplicationTotals,
  findPendingDetail, findApplicationCreator
} from '../repositories/reimbursement.repository.js';

// 本地时区的当天日期，统一输出 YYYY-MM-DD（避免 toISOString 在凌晨 0~8 点取到前一天）
function localYmd(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function assertYearApplicationAllowed(year, nowYear) {
  if (!year || year.status !== 'ACTIVE') throw new AppError('YEAR_APPLICATION_DISABLED', '该报销年度未启用或已关闭', 422);
  if (year.year_no !== nowYear && !year.allow_backfill) throw new AppError('YEAR_BACKFILL_DISABLED', '该报销年度当前不允许补登', 422);
}

// 数据库返回 snake_case，前端统一消费 camelCase
function mapYear(row) {
  return {
    id: row.id,
    yearNo: row.year_no,
    annualLimit: row.annual_limit === undefined ? undefined : Number(row.annual_limit),
    invoiceStartDate: row.invoice_start_date,
    invoiceEndDate: row.invoice_end_date,
    allowBackfill: row.allow_backfill,
    maleChildYearRule: row.male_child_year_rule,
    femaleChildYearRule: row.female_child_year_rule,
    status: row.status,
    isDefault: row.is_default,
    initializedFromYearId: row.initialized_from_year_id,
    remark: row.remark,
    updatedBy: row.updated_by
  };
}

function mapEmployee(row) {
  return {
    id: row.id,
    employeeNo: row.employee_no,
    name: row.name,
    gender: row.gender,
    department: row.department,
    hireDate: row.hire_date,
    leaveDate: row.leave_date,
    employmentStatus: row.employment_status,
    enabled: row.enabled
  };
}

function mapChild(row) {
  return {
    id: row.id,
    childName: row.child_name,
    gender: row.gender,
    birthDate: row.birth_date,
    enabled: row.enabled,
    disabledDate: row.disabled_date ?? null,
    status: childDisableStatus(row, localYmd())
  };
}

function mapPendingDetail(row) {
  return {
    detailId: Number(row.detail_id),
    applicationId: Number(row.application_id),
    applicationNo: row.application_no,
    yearNo: row.year_no,
    employeeNo: row.employee_no,
    employeeName: row.employee_name,
    department: row.department,
    beneficiaryType: row.beneficiary_type,
    categoryName: row.category_name,
    typeName: row.type_name,
    reimbursementTypeId: Number(row.reimbursement_type_id),
    applyDate: row.apply_date,
    invoiceName: row.invoice_name,
    invoiceNo: row.invoice_no,
    invoiceDate: row.invoice_date,
    totalAmount: Number(row.total_amount),
    selfPaid: Number(row.self_paid),
    reimbursementRate: Number(row.reimbursement_rate),
    reimbursementAmount: Number(row.reimbursement_amount),
    status: row.status
  };
}

function assertInvoiceDate({ invoiceDate, year, employee }) {
  if (!isWithinDateRange(invoiceDate, year.invoice_start_date, year.invoice_end_date)) {
    throw new AppError('INVOICE_DATE_OUT_OF_RANGE', `发票日期必须在${year.invoice_start_date}至${year.invoice_end_date}范围内`, 422);
  }
  if (invoiceDate < employee.hire_date) throw new AppError('INVOICE_BEFORE_HIRE_DATE', '发票日期早于员工入职日期', 422);
  if (employee.leave_date && invoiceDate > employee.leave_date) throw new AppError('INVOICE_AFTER_LEAVE_DATE', '发票日期晚于员工离职日期', 422);
}

async function classify(client, employee, invoiceName, invoiceDate, year) {
  if (employee.employment_status === 'RETIRED') return { beneficiaryType: 'RETIREE', childId: null };
  if (invoiceName === employee.name) return { beneficiaryType: 'EMPLOYEE', childId: null };
  const children = await getChildrenByName(client, employee.id, invoiceName);
  // 启用子女可用；已标记停用起始日期的子女，仅停用起始日期之前的发票可用
  const usable = children.filter(child => childUsableForInvoice(child, invoiceDate));
  if (usable.length > 1) throw new AppError('CHILD_NAME_AMBIGUOUS', '员工名下存在同名子女，无法自动判定', 422);
  const child = usable[0];
  if (!child) {
    const disabledByDate = children.filter(child => !child.enabled && child.disabled_date && String(invoiceDate) >= String(child.disabled_date));
    if (disabledByDate.length) {
      const disabledDate = String(disabledByDate[0].disabled_date);
      throw new AppError('CHILD_DISABLED', `子女“${invoiceName}”停用起始日期为${disabledDate}，仅该日期之前的发票可以申请（当前发票日期${invoiceDate}）`, 422);
    }
    if (children.some(child => !child.enabled)) {
      throw new AppError('CHILD_DISABLED', `子女“${invoiceName}”已停用，无法申请`, 422);
    }
    throw new AppError('BENEFICIARY_NOT_MATCHED', '发票姓名既不是员工本人，也不是已登记子女', 422);
  }
  if (!childYearAllowed(employee.gender, year.year_no, year.male_child_year_rule, year.female_child_year_rule)) {
    throw new AppError('CHILD_YEAR_NOT_ALLOWED', `${year.year_no}年度不符合该员工子女报销年度规则`, 422);
  }
  return { beneficiaryType: 'CHILD', childId: child.id };
}

export async function getContext(user) {
  return withTransaction(async client => {
    const defaultYear = await getDefaultYear(client);
    if (!defaultYear) throw new AppError('DEFAULT_YEAR_NOT_FOUND', '当前没有可用的默认报销年度账套', 500);
    const years = await client.query(`SELECT id, year_no, status, allow_backfill, is_default FROM reimbursement_years WHERE status='ACTIVE' ORDER BY year_no DESC`);
    const employee = await getEmployee(client, user.id);
    const setting = await client.query(`SELECT param_value FROM system_parameters WHERE param_key='children_visible' LIMIT 1`);
    const childrenVisible = String(setting.rows[0]?.param_value ?? 'true').toLowerCase() === 'true';
    const children = employee && childrenVisible ? (await getChildren(client, employee.id)).map(mapChild) : [];
    return { currentDate: localYmd(), defaultYear: mapYear(defaultYear), availableYears: years.rows.map(mapYear), employee: employee ? mapEmployee(employee) : null, children, canSubmitForOthers: canSubmitForOthers(user.role_code) };
  });
}

export async function getEmployeeLookup(employeeNo) {
  return withTransaction(async client => {
    const employee = await getEmployeeByNo(client, employeeNo);
    if (!employee) throw new AppError('EMPLOYEE_NOT_FOUND', '工号不存在或员工已停用', 404);
    const setting = await client.query(`SELECT param_value FROM system_parameters WHERE param_key='children_visible' LIMIT 1`);
    const visible = String(setting.rows[0]?.param_value ?? 'true').toLowerCase() === 'true';
    const children = visible ? await getChildren(client, employee.id) : [];
    return { employee: mapEmployee(employee), children: children.map(mapChild) };
  });
}

export async function searchEmployeeList(keyword) {
  const kw = String(keyword ?? '').trim();
  if (!kw) return [];
  return withTransaction(async client => {
    const rows = await searchEmployees(client, kw, 30);
    return rows.map(mapEmployee);
  });
}

export async function getQuota(user, employeeId, yearId) {
  const targetEmployeeId = Number(employeeId ?? user.id);
  if (!targetEmployeeId) throw new AppError('EMPLOYEE_ACCOUNT_REQUIRED', '未指定报销员工', 403);
  if (targetEmployeeId !== Number(user.id) && !canSubmitForOthers(user.role_code)) {
    throw new AppError('FORBIDDEN', '无权查看该员工的年度额度', 403);
  }
  return withTransaction(async client => {
    const employee = await getEmployee(client, targetEmployeeId);
    if (!employee) throw new AppError('EMPLOYEE_NOT_FOUND', '员工不存在', 404);
    const year = await getYear(client, yearId);
    if (!year) throw new AppError('YEAR_NOT_FOUND', '报销年度不存在', 404);
    await ensureQuotaRow(client, targetEmployeeId, yearId);
    const used = await getQuotaUsed(client, targetEmployeeId, yearId);
    const available = Math.max(0, Number(year.annual_limit) - used.approvedAmount - used.pendingAmount);
    return { year: year.year_no, annualLimit: Number(year.annual_limit), approvedAmount: used.approvedAmount, pendingAmount: used.pendingAmount, availableAmount: Math.round(available * 100) / 100 };
  });
}

function generateApplicationNo() {
  const now = new Date();
  const s = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const rnd = Math.floor(10000 + Math.random() * 90000);
  return `BX${s}${rnd}`;
}

export async function createApplication(user, payload) {
  // 审批角色可代任意员工提交；员工本人只能提交自己的申请
  const targetEmployeeId = payload.employeeId === undefined ? Number(user.id) : Number(payload.employeeId);
  if (!targetEmployeeId) throw new AppError('EMPLOYEE_ACCOUNT_REQUIRED', '当前账号未绑定员工主数据，无法申请', 403);
  const onBehalf = targetEmployeeId !== Number(user.id);
  if (onBehalf && !canSubmitForOthers(user.role_code)) throw new AppError('FORBIDDEN', '无权代他人提交报销申请', 403);
  return withTransaction(async client => {
    const employee = await getEmployee(client, targetEmployeeId);
    if (!employee) throw new AppError('EMPLOYEE_NOT_FOUND', '报销员工主数据不存在', 404);
    if (!employee.enabled) throw new AppError('EMPLOYEE_DISABLED', '报销员工已停用，无法提交', 403);
    const year = await getYear(client, payload.yearId);
    const nowYear = new Date().getFullYear();
    assertYearApplicationAllowed(year, nowYear);
    await ensureQuotaRow(client, employee.id, year.id);
    const used = await getQuotaUsed(client, employee.id, year.id);

    const seen = new Set();
    const prepared = [];
    let totalInvoiceAmount = 0;
    let totalSelfPaid = 0;
    let totalReimburseAmount = 0;

    for (const row of payload.details) {
      const normalizedInvoiceNo = row.invoiceNo?.trim();
  if (!normalizedInvoiceNo) throw new AppError('INVOICE_NO_REQUIRED', '发票号码不能为空', 422);
  
  if (seen.has(normalizedInvoiceNo)) throw new AppError('INVOICE_DUPLICATE_IN_APPLICATION', `申请内发票号码重复：${normalizedInvoiceNo}`, 409);
  seen.add(normalizedInvoiceNo);
  
  const existing = await client.query(`SELECT 1 FROM invoice_registry WHERE invoice_no = $1 LIMIT 1`, [normalizedInvoiceNo]);
  if (existing.rowCount) throw new AppError('INVOICE_ALREADY_REGISTERED', `发票号码已被注册：${normalizedInvoiceNo}`, 409);

  // 严格校验 reimbursementTypeId，防止 NaN
  const typeId = Number(row.reimbursementTypeId);
  if (Number.isNaN(typeId)) throw new AppError('REIMBURSEMENT_TYPE_INVALID', '报销类型ID无效', 422);

  const rt = await getRateType(client, typeId);
  if (!rt) throw new AppError('REIMBURSEMENT_TYPE_INVALID', `报销类型不存在或已停用：${row.reimbursementTypeId}`, 422);

  assertInvoiceDate({ invoiceDate: row.invoiceDate, year, employee });
  const beneficiary = await classify(client, employee, row.invoiceName, row.invoiceDate, year);
  const categoryExpected = beneficiary.beneficiaryType === 'EMPLOYEE' ? 'EMPLOYEE' : beneficiary.beneficiaryType === 'CHILD' ? 'CHILD' : 'RETIREE';
  if (rt.category_code !== categoryExpected) throw new AppError('REIMBURSEMENT_CATEGORY_MISMATCH', `发票姓名对应的报销分类为${categoryExpected}，但选择的报销类型属于${rt.category_code}`, 422);

  const selfPaidNum = Number(row.selfPaid);
  const totalAmountNum = Number(row.totalAmount);
  if (Number.isNaN(selfPaidNum) || Number.isNaN(totalAmountNum)) {
    throw new AppError('AMOUNT_INVALID', '发票总金额或个人自付金额必须为有效数字', 422);
  }
  const reimbursementAmount = calcReimbursementAmount(row.selfPaid, rt.reimbursement_rate);
      prepared.push({ ...row, invoiceNo: normalizedInvoiceNo, beneficiaryType: beneficiary.beneficiaryType, childId: beneficiary.childId, reimbursementRate: Number(rt.reimbursement_rate), reimbursementAmount, sourceType: 'MANUAL' });
      totalInvoiceAmount += row.totalAmount;
      totalSelfPaid += row.selfPaid;
      totalReimburseAmount += reimbursementAmount;
    }

    const available = Number(year.annual_limit) - used.approvedAmount - used.pendingAmount;
    if (Math.round(totalReimburseAmount * 100) > Math.round(available * 100)) {
      throw new AppError('REIMBURSEMENT_QUOTA_EXCEEDED', `本次申请报销金额${totalReimburseAmount.toFixed(2)}超过当前年度可用额度${Math.max(available,0).toFixed(2)}`, 422, { annualLimit: Number(year.annual_limit), approvedAmount: used.approvedAmount, pendingAmount: used.pendingAmount, requestedAmount: totalReimburseAmount, availableAmount: Math.max(available, 0) });
    }

    const application = await insertApplication(client, {
      applicationNo: generateApplicationNo(), employeeId: employee.id, yearId: year.id, applyDate: payload.applyDate,
      totalInvoiceAmount, totalSelfPaid, totalReimburseAmount
    });

// 安全校验 application.id
    const appId = Number(application?.id);
    if (Number.isNaN(appId)) {
      throw new AppError('APPLICATION_CREATE_FAILED', '生成申请单ID失败', 500);
    }

    for (const row of prepared) {
      const detail = await insertDetail(client, { 
        applicationId: appId, 
        employeeId: employee.id, 
        ...row, 
        reimbursementTypeId: Number(row.reimbursementTypeId) 
      });

      // 提取并确保 detail.id 是有效数字
      const detailId = Number(detail?.id ?? detail); 
      if (Number.isNaN(detailId)) {
        throw new AppError('DETAIL_CREATE_FAILED', '生成明细单ID失败', 500);
      }

      try { 
        // 必须使用安全的 detailId 和 appId，杜绝 NaN 传入数据库！
        await registerInvoice(client, row.invoiceNo, detailId, appId); 
      }
      catch (e) { 
        if (e?.code === '23505') throw new AppError('INVOICE_ALREADY_REGISTERED', `发票号码已被注册：${row.invoiceNo}`, 409); 
        throw e; 
      }
    }
    await client.query(`INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json) VALUES ($1,'REIMBURSEMENT','CREATE','APPLICATION',$2,$3::jsonb)`, [user.id, String(application.id), JSON.stringify({ applicationNo: application.application_no, yearId: year.id, totalReimburseAmount, submitterUserId: user.id, onBehalf, targetEmployeeId: employee.id })]);
    return { applicationNo: application.application_no, applicationId: application.id, year: year.year_no, totalReimburseAmount, status: application.status };
  });
}

export async function getMyApplications(user, { yearId, status, page=1, pageSize=20 }) {
  return withTransaction(async client => {
    const conditions = ['ra.employee_id = $1'];
    const params = [user.id];
    if (yearId !== undefined) { params.push(Number(yearId)); conditions.push(`ra.year_id = $${params.length}`); }
    if (status !== undefined) { params.push(Number(status)); conditions.push(`ra.status = $${params.length}`); }
    const where = conditions.join(' AND ');
    const count = await client.query(`SELECT COUNT(*)::int AS total FROM reimbursement_applications ra WHERE ${where}`, params);
    const offset = (Number(page)-1)*Number(pageSize);
    params.push(Number(pageSize), offset);
    const rows = await client.query(`
      SELECT ra.id, ra.application_no, ra.year_id, ra.apply_date, ra.status,
             ra.total_invoice_amount, ra.total_self_paid, ra.total_reimburse_amount,
             ry.year_no
      FROM reimbursement_applications ra JOIN reimbursement_years ry ON ry.id=ra.year_id
      WHERE ${where} ORDER BY ra.id DESC LIMIT $${params.length-1} OFFSET $${params.length}`, params);
    // 按年度小计（全量，不受分页影响）
    const totals = await client.query(`
      SELECT ry.year_no, COUNT(*)::int AS count, COALESCE(SUM(ra.total_reimburse_amount),0)::numeric(14,2) AS amount
      FROM reimbursement_applications ra JOIN reimbursement_years ry ON ry.id=ra.year_id
      WHERE ra.employee_id = $1 GROUP BY ry.year_no ORDER BY ry.year_no`, [user.id]);
    // 按报销日期小计（全量，不受分页影响）
    const dateTotals = await client.query(`
      SELECT to_char(ra.apply_date,'YYYY-MM-DD') AS apply_date,
             COUNT(*)::int AS count,
             COALESCE(SUM(ra.total_reimburse_amount),0)::numeric(14,2) AS amount
      FROM reimbursement_applications ra
      WHERE ra.employee_id = $1 GROUP BY ra.apply_date ORDER BY ra.apply_date DESC`, [user.id]);
    const items = rows.rows.map(r => ({
      id: r.id,
      applicationNo: r.application_no,
      yearId: r.year_id,
      yearNo: r.year_no,
      applyDate: r.apply_date,
      status: r.status,
      totalInvoiceAmount: Number(r.total_invoice_amount),
      totalSelfPaid: Number(r.total_self_paid),
      totalReimburseAmount: Number(r.total_reimburse_amount),
      details: []
    }));
    // 按申请单带出明细行（不含已驳回明细，与申请单合计口径一致）
    const ids = rows.rows.map(r => r.id);
    if (ids.length) {
      const d = await client.query(`
        SELECT rd.application_id, rd.invoice_name, rd.invoice_no, rd.invoice_date,
               rd.total_amount, rd.self_paid, rd.reimbursement_amount, rd.status
        FROM reimbursement_details rd
        WHERE rd.application_id = ANY($1::bigint[]) AND rd.status <> 2
        ORDER BY rd.application_id, rd.id`, [ids]);
      const byApp = new Map();
      for (const row of d.rows) {
        if (!byApp.has(row.application_id)) byApp.set(row.application_id, []);
        byApp.get(row.application_id).push({
          invoiceName: row.invoice_name,
          invoiceNo: row.invoice_no,
          invoiceDate: row.invoice_date,
          totalAmount: Number(row.total_amount),
          selfPaid: Number(row.self_paid),
          reimbursementAmount: Number(row.reimbursement_amount),
          status: Number(row.status)
        });
      }
      for (const item of items) item.details = byApp.get(item.id) ?? [];
    }
    return {
      items,
      page: Number(page),
      pageSize: Number(pageSize),
      total: count.rows[0].total,
      totalPages: Math.ceil(count.rows[0].total / Number(pageSize)),
      yearTotals: totals.rows.map(r => ({ yearNo: r.year_no, count: r.count, amount: Number(r.amount) })),
      dateTotals: dateTotals.rows.map(r => ({ applyDate: r.apply_date, count: r.count, amount: Number(r.amount) }))
    };
  });
}

export async function getApplication(user, applicationId) {
  return withTransaction(async client => {
    const r = await client.query(`SELECT ra.*, ry.year_no, e.employee_no, e.name AS employee_name, e.department FROM reimbursement_applications ra JOIN reimbursement_years ry ON ry.id=ra.year_id JOIN accounts e ON e.id=ra.employee_id WHERE ra.id=$1`, [applicationId]);
    const app = r.rows[0];
    if (!app) throw new AppError('NOT_FOUND', '申请单不存在', 404);
    if (user.role_code === 'EMPLOYEE' && Number(app.employee_id) !== Number(user.id)) throw new AppError('FORBIDDEN', '无权查看该申请单', 403);
    const d = await client.query(`SELECT rd.*, rc.code AS category_code, rc.name AS category_name, rt.code AS type_code, rt.name AS type_name FROM reimbursement_details rd JOIN reimbursement_types rt ON rt.id=rd.reimbursement_type_id JOIN reimbursement_categories rc ON rc.id=rt.category_id WHERE rd.application_id=$1 AND rd.status <> 2 ORDER BY rd.id`, [applicationId]);
    const rejected = await client.query(`SELECT rd.id, rd.invoice_name, rd.invoice_no, rd.invoice_date, rd.total_amount, rd.self_paid, rd.reimbursement_amount, rd.status FROM reimbursement_details rd WHERE rd.application_id=$1 AND rd.status=2 ORDER BY rd.id`, [applicationId]);
    return { application: app, details: d.rows, rejectedDetails: rejected.rows };
  });
}

// 审批修正仅允许：个人自付、报销类型（间接决定报销比例）、报销年月（申请单报销月份）
async function buildApprovalCorrection(client, detail, year, changes) {
  const selfPaid = changes.selfPaid ?? Number(detail.self_paid);
  validateSelfPaidAgainstTotal(selfPaid, Number(detail.total_amount));

  const typeId = Number(detail.reimbursement_type_id);
  let reimbursementTypeId = typeId;
  let rate = Number(detail.reimbursement_rate);
  if (changes.reimbursementTypeId !== undefined && changes.reimbursementTypeId !== typeId) {
    const rt = await getRateType(client, changes.reimbursementTypeId);
    if (!rt) throw new AppError('REIMBURSEMENT_TYPE_INVALID', '报销类型不存在或已停用', 422);
    if (rt.category_code !== detail.beneficiary_type) {
      throw new AppError('REIMBURSEMENT_CATEGORY_MISMATCH', `该明细的报销分类为${detail.beneficiary_type}，只能选择同分类的报销类型`, 422);
    }
    reimbursementTypeId = Number(rt.id);
    rate = Number(rt.reimbursement_rate);
  }

  const applyDate = changes.applyDate ?? detail.apply_date_text;
  if (!isWithinDateRange(applyDate, year.invoice_start_date, year.invoice_end_date)) {
    throw new AppError('APPLY_DATE_OUT_OF_RANGE', `报销年月须在${year.invoice_start_date}至${year.invoice_end_date}范围内`, 422);
  }

  return { selfPaid, reimbursementTypeId, rate, applyDate, reimbursementAmount: calcReimbursementAmount(selfPaid, rate) };
}

// 提交人不得审批自己提交（含代提交）的单据
async function assertNotSelfSubmitted(client, user, applicationId) {
  const creatorId = await findApplicationCreator(client, applicationId);
  if (creatorId !== null && Number(creatorId) === Number(user.id)) {
    throw new AppError('SELF_APPROVAL_FORBIDDEN', '不能审批自己提交的报销申请', 403);
  }
}

async function applyApproval(client, user, input, approved) {
  const detail = await findPendingDetail(client, input.detailId);
  if (!detail) throw new AppError('DETAIL_NOT_FOUND', '报销明细不存在', 404);
  if (Number(detail.status) !== 0) throw new AppError('DETAIL_ALREADY_PROCESSED', '该报销明细已处理', 409);
  await assertNotSelfSubmitted(client, user, detail.application_id);

  const year = await getYear(client, detail.year_id);
  const correction = approved ? await buildApprovalCorrection(client, detail, year, input) : null;

  const quotaEmployeeId = detail.employee_id;
  await ensureQuotaRow(client, quotaEmployeeId, detail.year_id);
  const usedBefore = await getQuotaUsed(client, quotaEmployeeId, detail.year_id);
  const detailAmountBefore = Number(detail.reimbursement_amount);
  const approvedAmount = approved ? correction.reimbursementAmount : 0;
  const delta = approvedAmount - detailAmountBefore;
  const projectedApproved = usedBefore.approvedAmount + approvedAmount;
  const projectedPending = usedBefore.pendingAmount - detailAmountBefore;
  const projectedOccupied = projectedApproved + Math.max(projectedPending, 0);
  if (projectedOccupied > Number(year.annual_limit)) {
    throw new AppError('REIMBURSEMENT_QUOTA_EXCEEDED', '审批后的年度额度将超出账套额度，无法通过', 422);
  }

  let changedFields = [];
  if (approved) {
    await client.query(`UPDATE reimbursement_details SET self_paid=$1, reimbursement_type_id=$2, reimbursement_rate=$3, reimbursement_amount=$4, status=1, updated_at=NOW() WHERE id=$5`, [correction.selfPaid, correction.reimbursementTypeId, correction.rate, correction.reimbursementAmount, detail.id]);

    if (correction.applyDate !== detail.apply_date_text) {
      await client.query(`UPDATE reimbursement_applications SET apply_date=$1, updated_at=NOW() WHERE id=$2`, [correction.applyDate, detail.application_id]);
    }

    // 修正留痕：仅记录发生变化的字段（字段名、旧值、新值），时间与操作人由记录本身承载
    const diff = diffFields(
      { selfPaid: Number(detail.self_paid), reimbursementTypeId: Number(detail.reimbursement_type_id), applyDate: detail.apply_date_text },
      { selfPaid: correction.selfPaid, reimbursementTypeId: correction.reimbursementTypeId, applyDate: correction.applyDate }
    );
    changedFields = diff.fields;
    if (diff.fields.length) {
      await client.query(`INSERT INTO approval_records(detail_id,application_id,operator_user_id,action,before_data,after_data,remark) VALUES($1,$2,$3,'EDIT',$4::jsonb,$5::jsonb,$6)`, [detail.id, detail.application_id, user.id, JSON.stringify(diff.beforeData), JSON.stringify(diff.afterData), input.remark]);
    }
    await client.query(`INSERT INTO approval_records(detail_id,application_id,operator_user_id,action,before_data,after_data,remark) VALUES($1,$2,$3,'APPROVE',$4::jsonb,$5::jsonb,$6)`, [detail.id, detail.application_id, user.id, JSON.stringify({ status: 0, reimbursementAmount: detailAmountBefore }), JSON.stringify({ status: 1, reimbursementAmount: correction.reimbursementAmount }), input.remark]);
  } else {
    await client.query(`UPDATE reimbursement_details SET status=2, updated_at=NOW() WHERE id=$1`, [detail.id]);
    await client.query(`DELETE FROM invoice_registry WHERE invoice_no=$1 AND detail_id=$2`, [detail.invoice_no, detail.id]);
    await client.query(`INSERT INTO approval_records(detail_id,application_id,operator_user_id,action,before_data,after_data,remark) VALUES($1,$2,$3,'REJECT',$4::jsonb,$5::jsonb,$6)`, [detail.id, detail.application_id, user.id, JSON.stringify({ status: 0, invoiceName: detail.invoice_name, invoiceDate: detail.invoice_date, selfPaid: Number(detail.self_paid), reimbursementAmount: detailAmountBefore }), JSON.stringify({ status: 2 }), input.remark]);
  }
  await refreshApplicationTotals(client, detail.application_id);
  await client.query(`INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json) VALUES ($1,'APPROVAL',$2,'DETAIL',$3,$4::jsonb)`, [user.id, approved ? 'APPROVE' : 'REJECT', String(detail.id), JSON.stringify({ applicationId: detail.application_id, delta, changedFields })]);
}

export async function approveDetail(user, input) { return withTransaction(client => applyApproval(client, user, input, true)); }
export async function rejectDetail(user, input) { return withTransaction(client => applyApproval(client, user, input, false)); }

const MAX_FILTER_BATCH = 1000;

// 审批待办筛选条件统一构造（列表查询与“按筛选条件批量处理”共用同一口径）
function buildPendingFilter(input = {}) {
  const conditions = ['rd.status=0'];
  const params = [];
  let hasFilter = false;
  const hasValue = (v) => v !== undefined && v !== null && String(v).trim() !== '';
  const checkDate = (value, label) => {
    const s = String(value).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new AppError('INVALID_FILTER', `${label}格式应为 YYYY-MM-DD`, 422);
    return s;
  };
  if (hasValue(input.yearId)) {
    const n = Number(input.yearId);
    if (!Number.isInteger(n)) throw new AppError('INVALID_FILTER', 'yearId 必须为整数', 422);
    params.push(n); conditions.push(`ra.year_id=$${params.length}`); hasFilter = true;
  }
  if (hasValue(input.applyDate)) {
    params.push(checkDate(input.applyDate, '报销日期')); conditions.push(`ra.apply_date=$${params.length}`); hasFilter = true;
  }
  if (hasValue(input.applyDateStart)) {
    params.push(checkDate(input.applyDateStart, '报销起始日期')); conditions.push(`ra.apply_date>=$${params.length}`); hasFilter = true;
  }
  if (hasValue(input.applyDateEnd)) {
    params.push(checkDate(input.applyDateEnd, '报销结束日期')); conditions.push(`ra.apply_date<=$${params.length}`); hasFilter = true;
  }
  if (hasValue(input.employeeNo)) {
    params.push(String(input.employeeNo).trim()); conditions.push(`e.employee_no=$${params.length}`); hasFilter = true;
  }
  if (hasValue(input.employeeKeyword)) {
    const escaped = String(input.employeeKeyword).trim().replace(/[\\%_]/g, '\\$&');
    params.push(`%${escaped}%`);
    conditions.push(`(e.employee_no ILIKE $${params.length} OR e.name ILIKE $${params.length})`);
    hasFilter = true;
  }
  if (hasValue(input.department)) {
    params.push(String(input.department).trim()); conditions.push(`e.department=$${params.length}`); hasFilter = true;
  }
  if (hasValue(input.applicationNo)) {
    params.push(String(input.applicationNo).trim()); conditions.push(`ra.application_no=$${params.length}`); hasFilter = true;
  }
  return { where: conditions.join(' AND '), params, hasFilter };
}

async function resolveBatchTargets(client, items, filter) {
  if (Array.isArray(items) && items.length) {
    return items.map(item => ({ ...item, detailId: Number(item?.detailId) }));
  }
  if (!filter || typeof filter !== 'object') {
    throw new AppError('BATCH_ITEMS_REQUIRED', '请选择待处理明细，或设置筛选条件后批量处理', 422);
  }
  const { where, params, hasFilter } = buildPendingFilter(filter);
  if (!hasFilter) throw new AppError('FILTER_REQUIRED', '按条件批量处理时至少需要设置一个筛选条件', 422);
  const r = await client.query(
    `SELECT rd.id FROM reimbursement_details rd JOIN reimbursement_applications ra ON ra.id=rd.application_id JOIN accounts e ON e.id=ra.employee_id WHERE ${where} ORDER BY rd.id LIMIT ${MAX_FILTER_BATCH + 1}`,
    params
  );
  if (r.rows.length > MAX_FILTER_BATCH) {
    throw new AppError('BATCH_TOO_LARGE', `当前筛选条件下待审批明细超过 ${MAX_FILTER_BATCH} 条，请缩小筛选范围后分批处理`, 422);
  }
  return r.rows.map(row => ({ detailId: Number(row.id) }));
}

async function runBatch(user, items, filter, approved) {
  return withTransaction(async client => {
    const targets = await resolveBatchTargets(client, items, filter);
    if (!targets.length) return [];
    const results = [];
    for (const item of targets) {
      await client.query('SAVEPOINT approval_item');
      try {
        const detailId = Number(item.detailId);
        if (!Number.isInteger(detailId)) throw new AppError('DETAIL_ID_INVALID', '明细ID无效', 422);
        await applyApproval(client, user, { ...item, detailId }, approved);
        await client.query('RELEASE SAVEPOINT approval_item');
        results.push({ detailId, success: true });
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT approval_item');
        await client.query('RELEASE SAVEPOINT approval_item');
        results.push({ detailId: Number(item.detailId), success: false, code: e.code ?? 'INTERNAL_ERROR', message: e.message });
      }
    }
    return results;
  });
}

export async function batchApprove(user, items, filter) { return runBatch(user, items, filter, true); }
export async function batchReject(user, items, filter) { return runBatch(user, items, filter, false); }

export async function approvalOptions() {
  return withTransaction(async client => {
    const rows = await client.query(`SELECT id, year_no, status FROM reimbursement_years ORDER BY year_no DESC`);
    return { years: rows.rows.map(r => ({ id: Number(r.id), yearNo: r.year_no, status: r.status })) };
  });
}

// 审批待办树状清单一次返回的明细上限（前端按 年度→报销日期→员工→申请单→明细 分组展示）
const MAX_PENDING_DETAILS = 5000;

export async function pendingApprovals(options = {}) {
  return withTransaction(async client => {
    const { where, params } = buildPendingFilter(options);
    const baseFrom = `FROM reimbursement_details rd JOIN reimbursement_applications ra ON ra.id=rd.application_id JOIN accounts e ON e.id=ra.employee_id`;
    const summaryRow = (await client.query(
      `SELECT COUNT(*)::int AS total,
              COALESCE(SUM(rd.total_amount),0)::numeric(14,2) AS total_invoice_amount,
              COALESCE(SUM(rd.self_paid),0)::numeric(14,2) AS total_self_paid,
              COALESCE(SUM(rd.reimbursement_amount),0)::numeric(14,2) AS total_reimbursement_amount
       ${baseFrom} WHERE ${where}`, params
    )).rows[0];
    const rows = await client.query(
      `SELECT rd.id AS detail_id, ra.id AS application_id, ra.application_no AS application_no, ry.year_no AS year_no, to_char(ra.apply_date,'YYYY-MM-DD') AS apply_date, e.employee_no AS employee_no, e.name AS employee_name, e.department AS department, rd.beneficiary_type AS beneficiary_type, rc.name AS category_name, rt.name AS type_name, rd.reimbursement_type_id AS reimbursement_type_id, rd.invoice_name AS invoice_name, rd.invoice_no AS invoice_no, rd.invoice_date AS invoice_date, rd.total_amount AS total_amount, rd.self_paid AS self_paid, rd.reimbursement_rate AS reimbursement_rate, rd.reimbursement_amount AS reimbursement_amount, rd.status AS status
       ${baseFrom}
       JOIN reimbursement_years ry ON ry.id=ra.year_id
       JOIN reimbursement_types rt ON rt.id=rd.reimbursement_type_id
       JOIN reimbursement_categories rc ON rc.id=rt.category_id
       WHERE ${where}
       ORDER BY ry.year_no DESC, ra.apply_date DESC, e.employee_no ASC, ra.id DESC, rd.id DESC
       LIMIT ${MAX_PENDING_DETAILS + 1}`, params
    );
    const truncated = rows.rows.length > MAX_PENDING_DETAILS;
    const items = rows.rows.slice(0, MAX_PENDING_DETAILS).map(mapPendingDetail);
    // total 为筛选条件下全部待审批明细数；tree 由前端按层次分组，各层汇总基于 items
    const total = summaryRow.total;
    return {
      items,
      total,
      truncated,
      maxDetails: MAX_PENDING_DETAILS,
      summary: {
        total,
        invoiceAmount: Number(summaryRow.total_invoice_amount),
        selfPaid: Number(summaryRow.total_self_paid),
        reimbursementAmount: Number(summaryRow.total_reimbursement_amount)
      }
    };
  });
}

// 只读：审批记录查询（方案1：管理端“审批记录/迁移审批记录”页面使用）
export async function approvalHistory({ yearId, importBatchNo, operatorUserId, operatorUsername, action, applicationNo, employeeNo, page = 1, pageSize = 20 }) {
  const pageNum = Math.max(1, Number(page) || 1);
  const sizeNum = Math.min(500, Math.max(1, Number(pageSize) || 20));
  const conditions = [];
  const params = [];
  if (yearId !== undefined && yearId !== null && String(yearId).trim() !== '') {
    const n = Number(yearId);
    if (!Number.isInteger(n)) throw new AppError('INVALID_FILTER', 'yearId 必须为整数', 422);
    params.push(n); conditions.push(`y.id = $${params.length}`);
  }
  if (importBatchNo && String(importBatchNo).trim()) { params.push(String(importBatchNo).trim()); conditions.push(`d.import_batch_no = $${params.length}`); }
  if (operatorUserId !== undefined && operatorUserId !== null && String(operatorUserId).trim() !== '') {
    const n = Number(operatorUserId);
    if (!Number.isInteger(n)) throw new AppError('INVALID_FILTER', 'operatorUserId 必须为整数', 422);
    params.push(n); conditions.push(`a.operator_user_id = $${params.length}`);
  }
  if (operatorUsername && String(operatorUsername).trim()) { params.push(String(operatorUsername).trim()); conditions.push(`u.username = $${params.length}`); }
  if (action && String(action).trim()) { params.push(String(action).trim().toUpperCase()); conditions.push(`a.action = $${params.length}`); }
  if (applicationNo && String(applicationNo).trim()) { params.push(`%${String(applicationNo).trim()}%`); conditions.push(`ra.application_no ILIKE $${params.length}`); }
  if (employeeNo && String(employeeNo).trim()) { params.push(`%${String(employeeNo).trim()}%`); conditions.push(`e.employee_no ILIKE $${params.length}`); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const from = `FROM approval_records a
    JOIN reimbursement_details d ON d.id = a.detail_id
    JOIN reimbursement_applications ra ON ra.id = a.application_id
    JOIN accounts e ON e.id = ra.employee_id
    JOIN reimbursement_years y ON y.id = ra.year_id
    JOIN accounts u ON u.id = a.operator_user_id`;
  return withTransaction(async client => {
    const count = await client.query(`SELECT COUNT(*)::int AS total, COUNT(DISTINCT a.application_id)::int AS applications ${from} ${where}`, params);
    // 汇总金额按“去重后的明细”求和，避免同一明细多次审批动作时重复累计
    const sum = await client.query(`SELECT COALESCE(SUM(dd.reimbursement_amount),0)::numeric(14,2) AS reimb_amount, COUNT(*)::int AS details
      FROM (SELECT DISTINCT a.detail_id ${from} ${where}) x
      JOIN reimbursement_details dd ON dd.id = x.detail_id`, params);
    const offset = (pageNum - 1) * sizeNum;
    const listParams = [...params, sizeNum, offset];
    const rows = await client.query(`SELECT a.id, a.detail_id, a.application_id, a.action, a.remark, a.created_at,
             a.before_data->>'reimbursementAmount' AS before_amount,
             a.after_data->>'reimbursementAmount' AS after_amount,
             ra.application_no, to_char(ra.apply_date,'YYYY-MM-DD') AS apply_date, ra.status AS application_status,
             e.employee_no, e.name AS employee_name, e.department,
             d.invoice_name, d.invoice_no, to_char(d.invoice_date,'YYYY-MM-DD') AS invoice_date, d.total_amount, d.self_paid,
             d.reimbursement_rate, d.reimbursement_amount, d.import_batch_no,
             y.id AS year_id, y.year_no,
             u.username AS operator_username, u.role_code AS operator_role
      ${from} ${where}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`, listParams);
    const total = count.rows[0].total;
    const items = rows.rows.map(r => ({
      id: r.id,
      detailId: r.detail_id,
      applicationId: r.application_id,
      applicationNo: r.application_no,
      yearId: r.year_id,
      yearNo: r.year_no,
      applyDate: r.apply_date,
      applicationStatus: Number(r.application_status),
      employeeNo: r.employee_no,
      employeeName: r.employee_name,
      department: r.department,
      invoiceName: r.invoice_name,
      invoiceNo: r.invoice_no,
      invoiceDate: r.invoice_date,
      totalAmount: Number(r.total_amount),
      selfPaid: Number(r.self_paid),
      reimbursementRate: Number(r.reimbursement_rate),
      reimbursementAmount: Number(r.reimbursement_amount),
      importBatchNo: r.import_batch_no,
      action: r.action,
      beforeReimbursementAmount: r.before_amount === null ? null : Number(r.before_amount),
      afterReimbursementAmount: r.after_amount === null ? null : Number(r.after_amount),
      operatorUsername: r.operator_username,
      operatorRole: r.operator_role,
      remark: r.remark,
      createdAt: r.created_at
    }));
    return {
      items,
      page: pageNum,
      pageSize: sizeNum,
      total,
      totalPages: Math.ceil(total / sizeNum),
      summary: {
        approvals: total,
        applications: count.rows[0].applications,
        details: sum.rows[0].details,
        reimbAmount: Number(sum.rows[0].reimb_amount)
      }
    };
  });
}

export async function getCategories() {
  return withTransaction(async client => {
    const rows = await client.query(`
      SELECT rc.id AS category_id, rc.code AS category_code, rc.name AS category_name,
             rt.id AS type_id, rt.code AS type_code, rt.name AS type_name,
             rt.reimbursement_rate
      FROM reimbursement_categories rc
      JOIN reimbursement_types rt ON rt.category_id = rc.id
      WHERE rc.enabled = true AND rt.enabled = true
      ORDER BY rc.sort_no, rt.sort_no
    `);
    // 可按分类分组返回，也可直接返回扁平数组（前端已做 flatMap）
    // 根据 ApplyView.vue 中的处理，它期望的是 [{ id, name, types: [...] }]
    // 但实际前端用了 flatMap，它期望的是扁平数组？实际上它用了 r.data.flatMap(x=>x.types.map(...))
    // 建议按分类分组返回，便于前端复用
    const grouped = {};
    for (const row of rows.rows) {
      const key = row.category_id;
      if (!grouped[key]) {
        grouped[key] = {
          id: Number(row.category_id),
          code: row.category_code,
          name: row.category_name,
          types: []
        };
      }
      grouped[key].types.push({
        id: Number(row.type_id),
        code: row.type_code,
        name: row.type_name,
        reimbursementRate: Number(row.reimbursement_rate)
      });
    }
    return Object.values(grouped);
  });
}
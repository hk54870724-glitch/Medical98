/**
 * 20261230backup.xlsx 业务数据导入脚本（清空业务表，保留员工及账户信息）
 * 以 mig_approver 名义补录历史已报销数据，沿用 MIG-20261223-A2026 口径。
 *
 * 用法：node deployment/archive/import-20261230-backup.mjs [xlsx-path]
 * 说明：一次性历史数据补录脚本，已归档；依赖 backend/.env 与 backend/node_modules，需在项目主目录执行。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// 归档位置：deployment/archive/，项目主目录为其上两级
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENV_FILE = path.join(ROOT, 'backend', '.env');
// 归档后不在 backend 目录内，按 backend/package.json 解析依赖（exceljs / pg）
const require = createRequire(path.join(ROOT, 'backend', 'package.json'));
const ExcelJS = require('exceljs');
const pg = require('pg');
const XLSX = process.argv[2] || 'C:/Users/1001013/Desktop/20261230backup.xlsx';
const BATCH = 'MIG-20261223-A2026';
const YEAR_NO = 2026;
const APPROVER_USERNAME = 'mig_approver';

function loadEnv() {
  const out = {};
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#') || !s.includes('=')) continue;
    const i = s.indexOf('=');
    out[s.slice(0, i).trim()] = s.slice(i + 1).trim();
  }
  return out;
}

const pad = (n) => String(n).padStart(2, '0');
const fmtDate = (v) => {
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if (typeof v === 'number') {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  throw new Error(`无法解析日期：${v}`);
};
const fmtTime = (v) => {
  if (v instanceof Date) {
    return `${fmtDate(v)} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}`;
  }
  return `${fmtDate(v)} 00:00:00`;
};
const cents = (v) => Math.round(Number(v) * 100);
const yuan = (c) => (c / 100).toFixed(2);

const CATEGORY_BY_PROJECT = {
  职工医药费: { categoryId: 1, type: 'EMPLOYEE' },
  子女医药费: { categoryId: 2, type: 'CHILD' },
  退休人员: { categoryId: 3, type: 'RETIREE' },
};
const TYPE_CODE_BY_NAME = {
  门诊_江苏医保: 'OJ',
  住院_江苏医保: 'IJ',
  公司认可的全额报销: 'FL',
};

async function main() {
  const env = loadEnv();
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  const client = await pool.connect();
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(XLSX);
    const ws = wb.getWorksheet('Data');
    if (!ws) throw new Error('附件缺少 Data 工作表');

    const rows = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (c) => row.getCell(c).value;
      const seq = Number(get(1));
      if (!Number.isInteger(seq)) continue;
      rows.push({
        excelRow: r,
        seq,
        applyDate: fmtDate(get(2)),
        project: String(get(3)).trim(),
        typeName: String(get(4)).trim(),
        rate: Number(get(5)),
        employeeName: String(get(6)).trim(),
        employeeNo: String(get(11)).trim(),
        invoiceName: String(get(12)).trim(),
        invoiceNo: String(get(13)).trim(),
        invoiceDate: fmtDate(get(14)),
        totalAmount: cents(get(15)),
        selfPaid: cents(get(16)),
        reimburseAmount: cents(get(17)),
        createdAt: fmtTime(get(18)),
      });
    }
    console.log(`读取附件 ${rows.length} 行`);

    await client.query('BEGIN');

    await client.query(`
      TRUNCATE reimbursement_applications, reimbursement_details, approval_records,
               invoice_registry, file_records, employee_year_quota, operation_logs, session
      RESTART IDENTITY CASCADE
    `);

    const accRes = await client.query('SELECT id,employee_no,name,employment_status,enabled FROM accounts');
    const accounts = new Map(accRes.rows.map((a) => [a.employee_no, a]));
    const childRes = await client.query('SELECT id,employee_id,child_name,enabled FROM employee_children');
    const children = new Map(childRes.rows.map((c) => [`${c.employee_id}|${c.child_name}`, c]));
    const typeRes = await client.query('SELECT id,category_id,code,reimbursement_rate FROM reimbursement_types');
    const types = new Map(typeRes.rows.map((t) => [`${t.category_id}|${t.code}`, t]));
    const yearRes = await client.query('SELECT id FROM reimbursement_years WHERE year_no=$1', [YEAR_NO]);
    if (!yearRes.rowCount) throw new Error(`年度账套 ${YEAR_NO} 不存在`);
    const yearId = yearRes.rows[0].id;
    const approverRes = await client.query('SELECT id FROM accounts WHERE username=$1', [APPROVER_USERNAME]);
    if (!approverRes.rowCount) throw new Error(`审批账号 ${APPROVER_USERNAME} 不存在`);
    const approverId = approverRes.rows[0].id;

    const issues = [];
    const groups = new Map();
    for (const row of rows) {
      const acc = accounts.get(row.employeeNo);
      if (!acc) throw new Error(`第 ${row.excelRow} 行工号 ${row.employeeNo} 在 accounts 中不存在`);
      if (acc.name !== row.employeeName) {
        throw new Error(`第 ${row.excelRow} 行姓名不一致：${row.employeeName} vs ${acc.name}`);
      }
      const project = CATEGORY_BY_PROJECT[row.project];
      if (!project) throw new Error(`第 ${row.excelRow} 行未知报销项目：${row.project}`);
      const typeCode = TYPE_CODE_BY_NAME[row.typeName];
      if (!typeCode) throw new Error(`第 ${row.excelRow} 行未知报销类型：${row.typeName}`);
      // 用户确认：按员工档案归 RETIREE
      const beneficiaryType = acc.employment_status === 'RETIRED' ? 'RETIREE' : project.type;
      const categoryId = beneficiaryType === 'RETIREE' ? 3 : project.categoryId;
      const type = types.get(`${categoryId}|${typeCode}`);
      if (!type) throw new Error(`第 ${row.excelRow} 行无匹配报销类型：${categoryId}|${typeCode}`);
      if (Math.abs(Number(type.reimbursement_rate) - row.rate) > 1e-6) {
        throw new Error(`第 ${row.excelRow} 行比例与类型配置不符：${row.rate} vs ${type.reimbursement_rate}`);
      }
      let child = null;
      if (beneficiaryType === 'CHILD') {
        child = children.get(`${acc.id}|${row.invoiceName}`) || null;
        if (!child) throw new Error(`第 ${row.excelRow} 行未登记子女：${row.employeeNo} → ${row.invoiceName}`);
      }
      const notes = [];
      if (beneficiaryType === 'RETIREE' && row.project !== '退休人员') notes.push('退休人员分类按D-12调整为退休人员医药费');
      if (acc.employment_status === 'RESIGNED') notes.push('离职后提交，按D-16确认保留');
      if (child && !child.enabled) notes.push('停用子女历史报销，按D-16确认保留');
      if (!/^\d{10}$/.test(row.invoiceNo)) notes.push('发票号非标准格式，按D-16保留原始票号');
      if (row.applyDate > '2026-12-31') notes.push('未来报销日期按D-16归入2026账套并保留原值');
      if (notes.length) issues.push({ row: row.excelRow, notes });

      const key = `${row.applyDate}|${acc.id}`;
      if (!groups.has(key)) {
        groups.set(key, {
          applyDate: row.applyDate,
          employeeId: acc.id,
          employeeNo: acc.employeeNo,
          items: [],
          minTime: row.createdAt,
          maxTime: row.createdAt,
        });
      }
      const g = groups.get(key);
      g.items.push({
        row,
        acc,
        child,
        beneficiaryType,
        typeId: type.id,
        notes,
      });
      if (row.createdAt < g.minTime) g.minTime = row.createdAt;
      if (row.createdAt > g.maxTime) g.maxTime = row.createdAt;
    }

    let appSeq = 0;
    let detailCount = 0;
    let sumInvoice = 0;
    let sumSelfPaid = 0;
    let sumReimb = 0;
    for (const g of groups.values()) {
      appSeq += 1;
      const applicationNo = `BX${YEAR_NO}MIG${String(appSeq).padStart(4, '0')}`;
      const totalInvoice = g.items.reduce((s, x) => s + x.row.totalAmount, 0);
      const totalSelf = g.items.reduce((s, x) => s + x.row.selfPaid, 0);
      const totalReimb = g.items.reduce((s, x) => s + x.row.reimburseAmount, 0);
      const appRes = await client.query(
        `INSERT INTO reimbursement_applications
         (application_no, employee_id, year_id, apply_date, status,
          total_invoice_amount, total_self_paid, total_reimburse_amount,
          submitted_at, completed_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8,$8,$9,$9) RETURNING id`,
        [
          applicationNo, g.employeeId, yearId, g.applyDate,
          yuan(totalInvoice), yuan(totalSelf), yuan(totalReimb),
          g.maxTime, g.minTime,
        ]
      );
      const applicationId = appRes.rows[0].id;
      for (const x of g.items) {
        const r = x.row;
        const remark = ['历史数据迁移补录（原已报销）', `批次${BATCH}`, ...x.notes].join('；');
        const detRes = await client.query(
          `INSERT INTO reimbursement_details
           (application_id, beneficiary_type, beneficiary_employee_id, child_id,
            reimbursement_type_id, invoice_name, invoice_no, invoice_date,
            total_amount, self_paid, reimbursement_rate, reimbursement_amount,
            status, source_type, created_at, updated_at,
            import_batch_no, legacy_row_ref, year_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1,'IMPORT',$13,$13,$14,$15,$16)
           RETURNING id`,
          [
            applicationId, x.beneficiaryType, x.acc.id, x.child?.id ?? null,
            x.typeId, r.invoiceName, r.invoiceNo, r.invoiceDate,
            yuan(r.totalAmount), yuan(r.selfPaid), r.rate, yuan(r.reimburseAmount),
            r.createdAt, BATCH, `Data!${r.seq + 1}`, yearId,
          ]
        );
        const detailId = detRes.rows[0].id;
        await client.query(
          `INSERT INTO invoice_registry
           (invoice_no, detail_id, application_id, registered_at, import_batch_no)
           VALUES ($1,$2,$3,$4,$5)`,
          [r.invoiceNo, detailId, applicationId, r.createdAt, BATCH]
        );
        await client.query(
          `INSERT INTO approval_records
           (detail_id, application_id, operator_user_id, action, remark, created_at)
           VALUES ($1,$2,$3,'APPROVE',$4,$5)`,
          [detailId, applicationId, approverId, remark, r.createdAt]
        );
        detailCount += 1;
        sumInvoice += r.totalAmount;
        sumSelfPaid += r.selfPaid;
        sumReimb += r.reimburseAmount;
      }
    }

    await client.query(
      `INSERT INTO operation_logs(user_id,module,action,target_type,target_id,detail_json)
       VALUES($1,'IMPORT','IMPORT','BACKUP_XLSX',NULL,$2::jsonb)`,
      [
        approverId,
        JSON.stringify({
          batch: BATCH,
          source: path.basename(XLSX),
          applications: appSeq,
          details: detailCount,
          exceptionRows: issues.length,
        }),
      ]
    );

    await client.query('COMMIT');
    console.log('导入完成：', JSON.stringify({
      applications: appSeq,
      details: detailCount,
      invoices: detailCount,
      approvals: detailCount,
      totalInvoiceAmount: yuan(sumInvoice),
      totalSelfPaid: yuan(sumSelfPaid),
      totalReimburseAmount: yuan(sumReimb),
      exceptionRows: issues.length,
    }, null, 2));
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('导入失败，已回滚：', e);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();

import bcrypt from 'bcryptjs';
import { env } from '../src/config/env.js';
import { buildInitialYearAccounts, INITIAL_CATEGORIES, INITIAL_TYPES, INITIAL_PARAMETERS } from '../src/config/init-defaults.js';
import { pool, withTransaction } from '../src/db/pool.js';

await withTransaction(async (client) => {
  const adminHash = await bcrypt.hash(env.DEFAULT_ADMIN_PASSWORD, 12);
  const financeHash = await bcrypt.hash(env.DEFAULT_FINANCE_PASSWORD, 12);

  // 统一账户模型：管理账号同样归属个人（含员工资料），可本人申请并代他人申请
  const insertAccountSql = `INSERT INTO accounts(
      employee_no, name, gender, department, employee_category, hire_date, employment_status,
      enabled, username, password_hash, role_code, must_change_password
    ) VALUES ($1,$1,'M','系统管理','MANAGEMENT',DATE '2000-01-01','ACTIVE',true,$1,$2,$3,true)
    ON CONFLICT (username) DO UPDATE SET enabled = true
    RETURNING id`;
  await client.query(insertAccountSql, [env.DEFAULT_ADMIN_USERNAME, adminHash, 'ADMIN']);
  await client.query(insertAccountSql, [env.DEFAULT_FINANCE_USERNAME, financeHash, 'FINANCE']);

  // 默认年度账套：按现行规则维护 2022-2027，额度统一 10000 元，2026 年为默认账套
  await client.query(`UPDATE reimbursement_years SET is_default = false WHERE is_default = true`);
  let previousYearId = null;
  for (const account of buildInitialYearAccounts()) {
    const result = await client.query(
      `INSERT INTO reimbursement_years(year_no, annual_limit, invoice_start_date, invoice_end_date, allow_backfill, male_child_year_rule, female_child_year_rule, status, is_default, initialized_from_year_id, remark)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (year_no) DO UPDATE SET
         annual_limit = EXCLUDED.annual_limit,
         invoice_start_date = EXCLUDED.invoice_start_date,
         invoice_end_date = EXCLUDED.invoice_end_date,
         allow_backfill = EXCLUDED.allow_backfill,
         male_child_year_rule = EXCLUDED.male_child_year_rule,
         female_child_year_rule = EXCLUDED.female_child_year_rule,
         status = EXCLUDED.status,
         is_default = EXCLUDED.is_default,
         initialized_from_year_id = COALESCE(reimbursement_years.initialized_from_year_id, EXCLUDED.initialized_from_year_id),
         remark = EXCLUDED.remark,
         updated_at = NOW()
       RETURNING id`,
      [
        account.yearNo,
        account.annualLimit,
        account.invoiceStartDate,
        account.invoiceEndDate,
        account.allowBackfill,
        account.maleChildYearRule,
        account.femaleChildYearRule,
        account.status,
        account.isDefault,
        previousYearId,
        account.remark
      ]
    );
    previousYearId = result.rows[0].id;
  }

  // 默认报销分类与报销类型（按现行规则 3 类 12 组合）
  const categoryIds = new Map();
  for (const category of INITIAL_CATEGORIES) {
    const result = await client.query(
      `INSERT INTO reimbursement_categories(code,name,enabled,sort_no)
       VALUES($1,$2,$3,$4)
       ON CONFLICT (code) DO UPDATE SET
         name = EXCLUDED.name, enabled = EXCLUDED.enabled, sort_no = EXCLUDED.sort_no,
         updated_at = NOW()
       RETURNING id`,
      [category.code, category.name, category.enabled, category.sortNo]
    );
    categoryIds.set(category.code, result.rows[0].id);
  }
  for (const type of INITIAL_TYPES) {
    await client.query(
      `INSERT INTO reimbursement_types(category_id,code,name,reimbursement_rate,enabled,sort_no)
       VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT (category_id,code) DO UPDATE SET
         name = EXCLUDED.name, reimbursement_rate = EXCLUDED.reimbursement_rate,
         enabled = EXCLUDED.enabled, sort_no = EXCLUDED.sort_no, updated_at = NOW()`,
      [categoryIds.get(type.categoryCode), type.code, type.name, type.reimbursementRate, type.enabled, type.sortNo]
    );
  }

  for (const item of INITIAL_PARAMETERS) {
    await client.query(
      `INSERT INTO system_parameters(param_key,param_value,param_type,description)
       VALUES($1,$2,$3,$4)
       ON CONFLICT(param_key) DO NOTHING`,
      item
    );
  }
});

await pool.end();
console.log('Seed completed. Initial accounts are marked must_change_password=true.');

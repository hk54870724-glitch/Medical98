import bcrypt from 'bcryptjs';
import { env } from '../src/config/env.js';
import { buildInitialYearAccounts } from '../src/config/init-defaults.js';
import { pool, withTransaction } from '../src/db/pool.js';

await withTransaction(async (client) => {
  const adminHash = await bcrypt.hash(env.DEFAULT_ADMIN_PASSWORD, 12);
  const financeHash = await bcrypt.hash(env.DEFAULT_FINANCE_PASSWORD, 12);

  const admin = await client.query(
    `INSERT INTO users(username, password_hash, role_code, enabled, must_change_password)
     VALUES ($1,$2,'ADMIN',true,true)
     ON CONFLICT (username) DO UPDATE SET enabled = true
     RETURNING id`,
    [env.DEFAULT_ADMIN_USERNAME, adminHash]
  );

  await client.query(
    `INSERT INTO users(username, password_hash, role_code, enabled, must_change_password)
     VALUES ($1,$2,'FINANCE',true,true)
     ON CONFLICT (username) DO UPDATE SET enabled = true
     RETURNING id`,
    [env.DEFAULT_FINANCE_USERNAME, financeHash]
  );

  // 默认年度账套：2022-2026 年逐年维护，额度统一 10000 元，2026 年为默认账套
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
        account.isDefault ? '系统初始化默认账套' : '系统初始化年度账套'
      ]
    );
    previousYearId = result.rows[0].id;
  }

  // 报销分类与报销类型不在初始化阶段预置，统一在部署迁移或运行期维护。

  const parameters = [
    ['employee_name_visible', 'true', 'BOOLEAN', '申请端是否显示员工姓名框'],
    ['children_visible', 'true', 'BOOLEAN', '申请端是否显示登记子女'],
    ['invoice_url_proxy_enabled', 'true', 'BOOLEAN', '是否启用发票 URL 代理'],
    ['ocr_enabled', 'true', 'BOOLEAN', '是否启用 OCR 解析'],
    ['session_timeout_minutes', '120', 'NUMBER', 'Session 会话超时时间（分钟）']
  ];
  for (const item of parameters) {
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

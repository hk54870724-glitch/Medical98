BEGIN;

-- 004：账户与员工信息物理合并为统一 accounts 表
--
-- 目标：
--   1) 每个员工（不论在职/退休/离职/停用）都有一条 accounts 记录，同时包含登录账号与员工资料；
--   2) 一个员工仅有一个登录账号，工号唯一、用户名唯一；
--   3) 管理角色（ADMIN/HR/FINANCE）同样归属个人账号，既可本人申请也可代他人申请；
--   4) 原有员工/账号历史数据、审批记录、操作日志等引用完整保留。

-- 1. 员工表升级为统一账户表（保留原 employees.id，业务表外键无需改值）
ALTER TABLE employees RENAME TO accounts;

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS username varchar(50);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS password_hash varchar(255);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS role_code varchar(30) NOT NULL DEFAULT 'EMPLOYEE';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT true;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS last_login_at timestamptz;

ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_role_code_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_role_code_check
  CHECK (role_code IN ('EMPLOYEE','HR','FINANCE','ADMIN'));

-- 旧 user id -> 合并后 account id 的映射（用于重映射审批人/操作人/更新人等历史引用）
CREATE TEMP TABLE tmp_user_account_map(old_user_id bigint PRIMARY KEY, account_id bigint NOT NULL) ON COMMIT DROP;

-- 2. 已绑定员工的账号：合并进对应员工记录（同一员工存在多个账号时取用户名=工号优先、id 最小者为主账号）
WITH ranked AS (
  SELECT u.id, u.employee_id, u.username, u.password_hash, u.role_code,
         u.must_change_password, u.last_login_at,
         ROW_NUMBER() OVER (
           PARTITION BY u.employee_id
           ORDER BY (u.username = a.employee_no) DESC, u.id
         ) AS rn
  FROM users u
  JOIN accounts a ON a.id = u.employee_id
  WHERE u.employee_id IS NOT NULL
)
UPDATE accounts a
SET username = r.username,
    password_hash = r.password_hash,
    role_code = r.role_code,
    must_change_password = r.must_change_password,
    last_login_at = r.last_login_at
FROM ranked r
WHERE r.rn = 1 AND r.employee_id = a.id;

INSERT INTO tmp_user_account_map(old_user_id, account_id)
SELECT u.id, u.employee_id
FROM users u
JOIN accounts a ON a.id = u.employee_id
WHERE u.employee_id IS NOT NULL;

-- 3. 先移除所有指向旧 users 的外键，避免后续重映射到 accounts.id 时违反旧约束
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conrelid::regclass AS tbl, conname
    FROM pg_constraint
    WHERE contype = 'f' AND confrelid = 'users'::regclass
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END $$;

-- 4. 未绑定员工的独立账号（如历史 admin/finance01）：在 accounts 中补建人员记录并保留原登录凭据
DO $$
DECLARE
  u RECORD;
  v_new_id bigint;
  v_base text;
  v_emp_no text;
  v_n int;
BEGIN
  FOR u IN SELECT * FROM users WHERE employee_id IS NULL ORDER BY id LOOP
    v_base := COALESCE(NULLIF(btrim(u.username), ''), 'account');
    v_emp_no := left(v_base, 50);
    v_n := 1;
    WHILE EXISTS (SELECT 1 FROM accounts WHERE employee_no = v_emp_no) LOOP
      v_n := v_n + 1;
      v_emp_no := left(v_base, 40) || '_' || v_n;
    END LOOP;

    INSERT INTO accounts(
      employee_no, name, gender, department, employee_category, hire_date, leave_date,
      employment_status, enabled, username, password_hash, role_code,
      must_change_password, last_login_at, created_at, updated_at
    ) VALUES (
      v_emp_no, left(v_base, 100), 'M', '系统管理', 'MANAGEMENT', DATE '2000-01-01', NULL,
      'ACTIVE', u.enabled, u.username, u.password_hash, u.role_code,
      u.must_change_password, u.last_login_at, COALESCE(u.created_at, NOW()), COALESCE(u.updated_at, NOW())
    ) RETURNING id INTO v_new_id;

    INSERT INTO tmp_user_account_map(old_user_id, account_id) VALUES (u.id, v_new_id);
  END LOOP;
END $$;

-- 5. 历史无登录账号的员工补建账号：用户名默认=工号（冲突时追加序号），初始密码统一为 12345678（DEFAULT_EMPLOYEE_PASSWORD），首次登录强制改密
DO $$
DECLARE
  r RECORD;
  v_base text;
  v_username text;
  v_n int;
BEGIN
  FOR r IN SELECT id, employee_no FROM accounts WHERE username IS NULL ORDER BY id LOOP
    v_base := r.employee_no;
    v_username := left(v_base, 50);
    v_n := 1;
    WHILE EXISTS (SELECT 1 FROM accounts WHERE username = v_username) LOOP
      v_n := v_n + 1;
      v_username := left(v_base, 40) || '_' || v_n;
    END LOOP;

    UPDATE accounts
    SET username = v_username,
        password_hash = '$2b$12$ovDF8.sa1WhILdz9fmEJ4uw1k87peyZh7K081yuIWhCHlImnfWRzW',
        role_code = 'EMPLOYEE',
        must_change_password = true
    WHERE id = r.id;
  END LOOP;
END $$;

-- 6. 重映射历史引用：审批人/操作人/更新人从旧 users.id 改为统一 accounts.id
UPDATE approval_records a
SET operator_user_id = m.account_id
FROM tmp_user_account_map m
WHERE a.operator_user_id = m.old_user_id;

-- 会话中的 userId 原指向 users.id，合并后含义变化，统一清空在线会话（升级后需重新登录）
DO $$
BEGIN
  IF to_regclass('public.session') IS NOT NULL THEN
    EXECUTE 'DELETE FROM session';
  END IF;
END $$;

UPDATE operation_logs l
SET user_id = m.account_id
FROM tmp_user_account_map m
WHERE l.user_id = m.old_user_id;

UPDATE reimbursement_years y
SET updated_by = m.account_id
FROM tmp_user_account_map m
WHERE y.updated_by = m.old_user_id;

UPDATE system_parameters p
SET updated_by = m.account_id
FROM tmp_user_account_map m
WHERE p.updated_by = m.old_user_id;

-- 7. 删除旧 users 表并重建指向 accounts 的外键
DROP TABLE users;

ALTER TABLE reimbursement_years
  ADD CONSTRAINT fk_reimbursement_years_updated_by
  FOREIGN KEY (updated_by) REFERENCES accounts(id) ON DELETE SET NULL;

ALTER TABLE approval_records
  ADD CONSTRAINT fk_approval_records_operator_user_id
  FOREIGN KEY (operator_user_id) REFERENCES accounts(id) ON DELETE RESTRICT;

ALTER TABLE system_parameters
  ADD CONSTRAINT fk_system_parameters_updated_by
  FOREIGN KEY (updated_by) REFERENCES accounts(id) ON DELETE SET NULL;

ALTER TABLE operation_logs
  ADD CONSTRAINT fk_operation_logs_user_id
  FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE SET NULL;

-- 8. 约束与索引：账号字段必填、用户名唯一、工号已唯一（原 employees_employee_no_key 随表改名为 accounts_employee_no_key）
ALTER TABLE accounts ALTER COLUMN username SET NOT NULL;
ALTER TABLE accounts ALTER COLUMN password_hash SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'accounts'::regclass AND conname = 'uq_accounts_username'
  ) THEN
    ALTER TABLE accounts ADD CONSTRAINT uq_accounts_username UNIQUE (username);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_accounts_role_code ON accounts(role_code);
CREATE INDEX IF NOT EXISTS idx_accounts_employment_status ON accounts(employment_status);
CREATE INDEX IF NOT EXISTS idx_accounts_enabled ON accounts(enabled);

COMMENT ON TABLE accounts IS '统一账户与员工信息表：每个员工/人员一条记录，同时承载登录账号与员工资料';
COMMENT ON COLUMN accounts.username IS '登录用户名（唯一）';
COMMENT ON COLUMN accounts.password_hash IS '登录密码哈希';
COMMENT ON COLUMN accounts.role_code IS '角色：EMPLOYEE/HR/FINANCE/ADMIN，管理角色可本人申请并代他人申请';
COMMENT ON COLUMN accounts.enabled IS '统一启用状态：停用账号即同步停用员工信息';

INSERT INTO schema_migrations(version) VALUES ('004_unify_accounts_employee') ON CONFLICT (version) DO NOTHING;

COMMIT;

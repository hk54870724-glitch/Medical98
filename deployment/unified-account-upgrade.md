# 统一账户模型（账号 + 员工资料 + 子女）—— 现状说明

> 本文由最新代码重新生成。原 `employees`（员工主数据）与 `users`（登录账号）已在迁移 `backend/migrations/004_unify_accounts_employee.sql` 中物理合并为统一的 `accounts` 表；历史上的 A/B 方案评估文档已随冗余清理移除。

## 一、数据模型

- `accounts`：一个人员一条记录，同时保存
  - 员工资料：`employee_no`（唯一）、`name`、`gender`、`department`、`employee_category`（MANAGEMENT/DIRECT/INDIRECT）、`hire_date`、`leave_date`、`employment_status`（ACTIVE/RESIGNED/RETIRED）、`enabled`
  - 登录账号：`username`（唯一）、`password_hash`、`role_code`（EMPLOYEE/HR/FINANCE/ADMIN）、`must_change_password`、`last_login_at`
- `employee_children.employee_id` 外键指向 `accounts.id`（列名沿用 `employee_id`）
- 业务表外键仍指向 `accounts.id`：`reimbursement_applications.employee_id`、`reimbursement_details.beneficiary_employee_id`、`employee_year_quota.employee_id`、`approval_records.operator_user_id`、`operation_logs.user_id` 等

## 二、迁移 004 执行内容

1. `ALTER TABLE employees RENAME TO accounts`，并补充 `username`、`password_hash`、`role_code`、`must_change_password`、`last_login_at`。
2. 已绑定员工的旧账号合并进对应员工记录（同一员工存在多个账号时，用户名 = 工号的优先，其次 id 最小者）。
3. 移除所有指向旧 `users` 的外键。
4. 未绑定员工的独立账号（如 `admin`、`finance01`）在 `accounts` 中补建人员记录（部门“系统管理”、员工属性 MANAGEMENT、入职日期 2000-01-01）。
5. 历史上无登录账号的员工补建账号：用户名默认 = 工号（冲突时追加 `_2`、`_3`…），初始密码统一为 `DEFAULT_EMPLOYEE_PASSWORD`（默认 `12345678`）的 bcrypt 哈希，`must_change_password = true`。
6. 重映射历史引用：`approval_records.operator_user_id`、`operation_logs.user_id`、`reimbursement_years.updated_by`、`system_parameters.updated_by` 由旧 `users.id` 改为 `accounts.id`。
7. 清空在线 `session` 表（升级后所有用户需重新登录）。
8. 删除旧 `users` 表，重建指向 `accounts` 的外键，新增 `uq_accounts_username` 唯一约束与角色/员工状态/启用索引。

> 迁移不可逆（`users` 表会删除），升级前请务必备份数据库。

## 三、当前业务规则

1. **一个人员一条记录**：员工资料与登录账号不再分别创建再绑定；管理角色（ADMIN/HR/FINANCE）同样归属个人账号，同样拥有工号、姓名等员工字段。
2. **所有人员保留账号**：无论在职、离职、退休或停用，均有 `accounts` 记录；停用只影响登录与申请，不删除记录。
3. **账号唯一、工号唯一**：`employee_no` 与 `username` 分别唯一。
4. **停用/启用联动**：
   - 停用账号（`enabled=false` 或调用停用接口）：若 `employment_status=ACTIVE`，同步改为 `RESIGNED`；其启用中的子女同步停用，`disabled_date` 取 `COALESCE(disabled_date, 当天)`。
   - 重新启用账号：若 `employment_status=RESIGNED`，恢复为 `ACTIVE`；子女不自动恢复，需在子女管理中单独启用。
5. **管理角色可本人申请也可代他人申请**：申请页默认本人申请，可检索切换到任意启用员工；额度按所选员工核算；自己提交的单据（含代提交）不能由本人审批。
6. **页面合并**：原「员工主数据」「账号」两个页面合并为「员工账号」页面（路由 `/admin/accounts`），旧路由 `/admin/employees`、`/admin/users` 自动重定向到 `/admin/accounts`。

## 四、接口与页面

| 能力 | 接口 |
|---|---|
| 账号列表（关键字/角色/账号状态/员工状态/仅在职/分页） | `GET /api/v1/admin/accounts` |
| 账号详情 / 新增 / 更新 | `GET/POST/PUT /api/v1/admin/accounts[/:id]` |
| 重置密码 / 启用 / 停用 | `POST /api/v1/admin/accounts/:id/reset-password`、`/enable`、`/disable` |
| 子女列表 / 新增 / 更新 / 停用 / 启用 | `GET/POST /api/v1/admin/accounts/:employeeId/children`、`PUT /api/v1/admin/children/:id`、`DELETE /api/v1/admin/children/:id`、`POST /api/v1/admin/children/:id/enable` |
| CSV 导入（兼容旧路径） | `POST /api/v1/admin/accounts/import`、`POST /api/v1/admin/employees/import` |
| 主数据导出 | `GET /api/v1/admin/master-data/export` |

前端：`frontend/src/views/AdminAccountsView.vue`、`frontend/src/api/admin.js`。

## 五、验证

- 执行 `npm run init` 后确认 `accounts` 表存在且无 `users` 表（迁移 004 已执行）。
- 管理端「员工账号」可完成新增/编辑/停用/启用/重置密码/子女维护。
- 停用账号后：该账号立即无法登录，员工状态变为离职，子女被停用且带停用日期。
- 重新启用账号后：员工状态恢复在职，子女保持停用。
- 相关自动化测试：`backend/tests/admin-import.test.js`、`backend/tests/init-defaults.test.js`。

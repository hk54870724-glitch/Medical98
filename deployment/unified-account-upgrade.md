# 账号与员工信息统一合并（B 方案 / 统一账户模型）升级说明（v19）

> 本次按确认的 **B 方案（物理合并为统一表）** 实施：原 `employees`（员工主数据）与 `users`（登录账号）合并为 `accounts` 一张表。`deployment/account-employee-merge-proposal.md` 中的 A/B 对比为历史评估，以本说明与迁移脚本 `004_unify_accounts_employee.sql` 为准。

## 一、目标与规则

1. **一个人员一条记录**：每条 `accounts` 同时保存员工资料（工号、姓名、性别、部门、员工属性、入职/离职日期、员工状态、启用）与登录账号（用户名、密码哈希、角色、首次登录强制改密、最近登录时间）。
2. **账号与员工资料关联**：不再分别创建再绑定；账号即员工/人员本身，管理角色（ADMIN/HR/FINANCE）也归属个人账号。
3. **所有人员都保留账号**：无论在职、离职、退休或停用，均有账号记录；停用只影响登录与申请，不删除账号。
4. **账号唯一、工号唯一**：`employee_no` 唯一（沿用原约束）、`username` 唯一（新增 `uq_accounts_username`）、一个员工只有一个登录账号。
5. **停用同步员工信息**：账号停用（`enabled=false`）时，若员工状态为在职则同步改为离职（`RESIGNED`），并同步停用其启用中的子女（未设置停用起始日期的以当天作为起始日期）；重新启用账号时，若状态为离职则恢复在职。子女仍需按停用起始日期规则单独维护。
6. **管理角色可本人申请也可代他人申请**：申请页默认“本人申请”，可检索切换到任意启用员工“代他人申请”，也可一键【恢复本人】；额度按所选员工核算，本人提交的单据仍不可由本人审批。
7. **重新设计录入界面**：原“员工主数据”“账号”两个页面合并为【员工账号】页面（路由 `/admin/accounts`，旧路由 `/admin/employees`、`/admin/users` 自动重定向），新增/编辑弹窗分“账号信息 / 员工信息 / 子女信息”三段维护；保留 CSV 导入与 Excel 主数据导出。

## 二、数据库迁移（`004_unify_accounts_employee.sql`）

执行 `npm run migrate` 时自动应用（幂等记录 `004_unify_accounts_employee`）：

1. `employees` 重命名为 `accounts`，新增 `username`、`password_hash`、`role_code`（默认 `EMPLOYEE`，CHECK 四角色）、`must_change_password`、`last_login_at`。
2. 已绑定员工的账号合并进对应员工记录；同一员工存在多个账号时，优先取“用户名=工号”的账号，其次取 `id` 最小者作为主账号（其余重复绑定账号不再保留独立登录能力，请升级后核对管理角色账号）。
3. 未绑定员工的独立账号（如历史 `admin`、`finance01`）在 `accounts` 中补建人员记录：工号=原用户名（冲突时追加 `_2` 等）、姓名=原用户名、性别 M、部门“系统管理”、员工属性 MANAGEMENT、入职日期 `2000-01-01`、在职且启用，**保留原密码哈希与角色**。
4. 历史无登录账号的员工自动补账号：用户名默认=工号（冲突追加 `_2` 等），角色 `EMPLOYEE`，初始密码统一为 `DEFAULT_EMPLOYEE_PASSWORD`（默认 `12345678`），首次登录强制改密。
5. 历史引用重映射：`approval_records.operator_user_id`、`operation_logs.user_id`、`reimbursement_years.updated_by`、`system_parameters.updated_by` 从旧 `users.id` 改指向对应 `accounts.id`。
6. 清空在线会话（`session` 表，若存在）：升级后所有用户需重新登录。
7. 删除 `users` 表，重建指向 `accounts(id)` 的外键（审批记录 `RESTRICT`，其余 `SET NULL` / `CASCADE` 保持原语义），新增 `username` 唯一约束与角色/员工状态/启用索引。

> 迁移不可逆（`users` 表会删除），升级前请务必备份数据库。

## 三、接口与功能变化

- 登录/当前用户/改密：均查询 `accounts`，登录名即 `username`；返回 `id`、`username`、`role`、`employeeId`（等于账号 id）、`employeeNo`、`name`、`enabled`、`mustChangePassword`。
- 管理接口：`/admin/employees`、`/admin/users` 合并为 `/admin/accounts` 系列：
  - `GET /admin/accounts`（关键词/角色/员工状态/账号状态分页）、`GET /admin/accounts/:id`（含子女）
  - `POST /admin/accounts`、`PUT /admin/accounts/:id`、`POST /admin/accounts/:id/reset-password|enable|disable`
  - `POST /admin/accounts/import`（CSV 导入；旧 `/admin/employees/import` 兼容指向同一处理）
  - 子女：`GET/POST /admin/accounts/:id/children`、`PUT/DELETE /admin/children/:id`、`POST /admin/children/:id/enable`
  - 主数据导出 `GET /admin/master-data/export` 输出“员工账号 / 子女”两个 Sheet。
- 申请/审批/额度接口路径不变，内部按统一账号 id 关联员工与申请人。

## 四、主数据导入/导出（Excel）

- 新格式（推荐）：`员工账号` Sheet（列：工号、姓名、性别、部门、员工属性、入职日期、离职日期、状态、用户名、角色、初始密码、启用）＋`子女` Sheet（工号、子女姓名、性别、出生日期、子女报销失效日、启用）。
  - 工号必填且文件内唯一；用户名留空默认=工号；角色留空默认 `EMPLOYEE`（已有账号保留原角色）；初始密码留空时新增账号使用 `DEFAULT_EMPLOYEE_PASSWORD`，已有账号不会被重置。
  - 导出文件“初始密码”列恒为空（绝不导出密码哈希），可直接再次导入。
- 兼容旧格式：`员工` + `员工账号` 分离 Sheet、旧版员工+子女合并花名册（roster）仍可导入，系统自动合并为统一账号记录；仅出现在旧“账号”Sheet 的人员按独立管理账号补建（工号=用户名、系统管理、入职日期 `2000-01-01`）。
- 模板生成：`npm run template:master`；预览/导入：`npm run import:master -- --file <xlsx> --dry-run` 等（参数见 `--help`）；导出：`npm run export:master`。
- CSV 导入仍可用：按工号覆盖更新员工资料，新工号自动建账号（用户名=工号，角色 EMPLOYEE，默认密码 `DEFAULT_EMPLOYEE_PASSWORD`，首次登录改密）。

## 五、部署步骤

1. **备份数据库**（必须）：使用 `pg_dump` 或数据库备份工具完整备份。
2. 覆盖源码/前端构建产物（更新包已包含 `frontend/dist`；如服务器自行构建，执行 `cd frontend && npm install && npm run build`）。本次无新增 npm 依赖。
3. 后端环境变量（可选）：在 `backend/.env` 增加 `DEFAULT_EMPLOYEE_PASSWORD=12345678`（不配置则使用默认值 `12345678`，长度至少 8 位）；请升级后提醒使用初始密码的人员尽快改密。
4. 执行数据库迁移：`cd backend && npm run migrate`，确认输出包含 `Applied migration: 004_unify_accounts_employee`。
5. 全新环境可执行 `npm run seed` 初始化默认管理员/财务账号与年度账套；已有生产数据的环境**不要**执行 `seed`（避免重置默认账号状态或默认账套）。
6. 重启后端服务；浏览器 `Ctrl+F5` 强制刷新前端缓存。
7. 历史 `account_batch/` 批量建号绑定脚本基于旧 `users/employees` 分离模型，**已作废，请勿再执行**；请统一使用【员工账号】页面或 Excel 主数据导入。

## 六、升级后验证清单

1. 所有用户需重新登录；原管理员/财务账号密码不变可正常登录；原员工账号（用户名=工号或原用户名）正常登录。
2. 因长期无账号而自动补账号的历史员工：使用“工号（或追加序号后的用户名）+ `12345678`”登录，首次登录被强制跳转改密页。
3. 菜单仅显示【员工账号】；可查询、新增、编辑（账号/员工/子女三段）、重置密码、停用/启用、CSV 导入、导出主数据。
4. 停用某员工账号：账号状态变为停用、员工状态在职→离职、启用中子女变为停用且带停用起始日期；重新启用后员工状态恢复在职。
5. 申请页：管理员/HR/财务默认显示“本人申请”，可直接提交本人单据；检索工号或姓名可切换为“代他人申请”，点击【恢复本人】可切回；普通员工仍只能本人申请。
6. Excel 导出文件包含“员工账号”“子女”两个 Sheet，且可原样导入（预览无错误、二次导入无变化）。
7. 历史审批记录、操作日志、年度账套更新人、系统参数更新人显示/关联正常，无外键或孤立引用报错。

## 七、回滚

迁移会删除 `users` 表并改写历史引用，**无法通过反向 SQL 安全回滚**。如需回滚，请停止服务后使用升级前的数据库备份恢复，并回退到 v18 代码/前端产物。

# 账号启用状态与员工在职状态规则 —— 现状说明

> **历史沿革**：本文件早期版本描述“只有在职员工才能创建/绑定账号，退休/离职不建号”。该规则已被统一账户模型（迁移 `004_unify_accounts_employee.sql`）取代：**所有人员（在职/离职/退休/停用）均保留一条 `accounts` 记录**。以下为最新代码的实际行为。

## 一、当前规则

### 1. 账号记录一律保留

- `accounts` 中每人一条记录，`employment_status` 为 `ACTIVE`（在职）/ `RESIGNED`（离职）/ `RETIRED`（退休）。
- 停用账号只置 `enabled=false`，不删除记录；停用后不可登录（登录校验 `enabled`，已登录会话在下次请求时被清除）。
- 登录只校验 `enabled=true` 与密码，不额外限制 `employment_status`。

### 2. 启用/停用与员工状态联动

- 停用账号（`PUT /admin/accounts/:id` 传 `enabled=false` 或 `POST /admin/accounts/:id/disable`）：
  - `ACTIVE → RESIGNED`；`RETIRED` 保持不变；
  - 该账号下启用中的子女同步停用：`enabled=false`，`disabled_date = COALESCE(disabled_date, CURRENT_DATE)`。
- 重新启用账号（`POST /admin/accounts/:id/enable`）：
  - `RESIGNED → ACTIVE`；`RETIRED` 保持退休；
  - **子女不自动恢复**，需在子女管理中单独启用。

### 3. 新增/编辑账号的字段校验

- 必填：工号（≤ 50 位）、姓名、性别（M/F）、入职日期；离职日期若填写则不得早于入职日期。
- 员工属性：`MANAGEMENT` / `DIRECT` / `INDIRECT`（亦接受中文 管理/直接员工/间接员工），默认 `DIRECT`。
- 角色：`EMPLOYEE` / `HR` / `FINANCE` / `ADMIN`，默认 `EMPLOYEE`。
- 用户名：默认取工号；须匹配 `^[A-Za-z0-9_.-]{2,50}$`。
- 员工状态：`ACTIVE` / `RESIGNED` / `RETIRED`，默认 `ACTIVE`。
- 新建账号必须提供符合密码策略的初始密码，且 `must_change_password=true`。

### 4. 查询与筛选

`GET /api/v1/admin/accounts` 支持：`keyword`（工号/姓名/用户名/部门模糊匹配）、`roleCode`、`enabled`、`employmentStatus`、`activeOnly=true`（仅 `enabled=true AND employment_status='ACTIVE'`）、`page`、`pageSize`（1～200，默认 20）。

### 5. 申请端只允许启用员工

- 代他人申请的员工检索（`/reimbursements/employees/search`、`/employees/lookup`）只返回 `enabled=true` 的账号。
- 提交申请时目标员工 `enabled=false` 返回 `EMPLOYEE_DISABLED`。

### 6. 两种导入的差异

- **CSV 导入**（`POST /api/v1/admin/accounts/import` 或兼容路径 `/admin/employees/import`）：按工号 upsert；已有工号更新员工资料并置 `enabled=true`；新工号自动建号（用户名 = 工号、角色 `EMPLOYEE`、初始密码 `DEFAULT_EMPLOYEE_PASSWORD`、强制改密）。CSV 不含“启用/角色/用户名”列，不改变已有账号的角色与密码。
- **主数据 Excel 导入**（`npm run import:master`）：按“员工账号”Sheet 的“启用 / 角色 / 用户名 / 初始密码”列写入，支持任意在职状态与角色，是完整的主数据迁移通道。

## 二、实现位置

- `backend/src/services/admin.service.js`：`listAccounts`、`createAccount`、`updateAccount`、`disableAccount`、`enableAccount`、`importEmployeesFromCsv`
- `backend/src/controllers/auth.controller.js`：`login`（校验 `enabled`）
- `backend/src/middleware/auth.js`：`loadCurrentUser`（停用即清除会话）
- `backend/src/services/reimbursement.service.js`：`searchEmployeeList`、`getEmployeeLookup`、`createApplication`

## 三、验证步骤

1. 管理端新增一个在职员工账号并登录成功；将其停用后立即无法登录，员工状态显示离职，其子女被停用并带停用日期。
2. 重新启用该账号：员工状态恢复在职，子女仍为停用状态。
3. 账号列表按“账号状态=停用”“员工状态=离职”分别筛选，结果符合预期。
4. HR 在申请页检索员工时，只能检索到启用状态的员工。

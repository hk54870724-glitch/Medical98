# 审批角色员工模糊检索与申请页默认报销日期 —— 现状说明

> 本文由最新代码重新生成。无数据库结构变更、无新增依赖。

## 一、员工检索（审批角色）

- 接口 `GET /api/v1/reimbursements/employees/search?keyword=xxx`（需登录，角色 HR / FINANCE / ADMIN）：
  - `keyword` 同时匹配 `employee_no` 与 `name`（PostgreSQL `ILIKE` 包含匹配，大小写不敏感）；
  - 仅返回 `enabled = true` 的账号（含在职、退休）；
  - 排序：工号精确匹配优先 → 姓名精确匹配优先 → 工号升序，最多 30 条；
  - 对 `%`、`_`、`\` 转义，按字面量匹配。
- 配套精确查询 `GET /api/v1/reimbursements/employees/lookup?employeeNo=xxx`：返回单个启用员工及其子女（受 `children_visible` 参数控制），用于选定员工后加载子女与额度。
- 前端申请页表现为“代他人申请”输入框与【检索员工】按钮，检索规则与焦点跳转详见 `apply-lookup-focus-jump.md`。

## 二、默认报销日期规则

`frontend/src/utils/date.js` 的 `defaultApplyDate(now)`：

- 系统日期 **> 20 日**：取下个月 20 日（如 2026-12-28 → 2027-01-20，自动跨月/跨年）；
- 系统日期 **≤ 20 日**：取当月 20 日。

申请页初始化与【清除内容】不影响已选报销日期；每个申请单的报销日期可以在表单中手动修改。

## 三、代码位置

- 后端：`src/repositories/reimbursement.repository.js`（`searchEmployees`）、`src/services/reimbursement.service.js`（`searchEmployeeList`）、`src/controllers/reimbursement.controller.js`、`src/routes/reimbursement.routes.js`
- 前端：`frontend/src/api/reimbursement.js`、`frontend/src/utils/date.js`、`frontend/src/views/ApplyView.vue`
- 测试：`frontend/tests/date.test.js`

## 四、验证

1. 管理员或 HR 登录 → 进入「报销申请」：
   - 输入工号片段或姓名片段 → 点击【检索员工】→ 下方出现结果列表（工号/姓名/部门/在职状态）；
   - 只命中 1 条或精准匹配时自动选中并提示“已选定报销员工：姓名（工号）”；
   - 输入不存在的关键词提示“未找到匹配的员工”；
   - 已停用员工检索不到；退休员工可检索并用于退休人员分类报销；
   - 选中后额度按所选员工显示。
2. 默认报销日期：
   - 2026-12-28（>20 日）→ 页面默认显示 `2027-01-20`；
   - 2026-12-20 → 显示 `2026-12-20`；2026-12-21 → 显示 `2027-01-20`。
3. 普通 EMPLOYEE 账号无检索栏，默认报销日期规则同样生效。

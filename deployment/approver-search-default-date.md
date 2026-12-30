# 审批角色按工号/姓名模糊检索员工 + 申请页默认报销日期自动跨月 —— 升级说明

本次变更解决两点：

1. 管理员 / HR（以及 FINANCE）角色在「报销申请」页需要先检索员工。原先只能按工号精确检索，现增加**按工号或姓名模糊检索**，检索结果列表点选即可。
2. 「报销年度」后的「报销日期」默认值按系统日期自动判断：**大于 20 日**时自动取**下个月 20 日**（例如 2026-12-28 → 2027-01-20）；当月 20 日及以前取当月 20 日。

## 一、后端改动

- 新增接口 `GET /api/v1/reimbursements/employees/search?keyword=xxx`（仅 HR / FINANCE / ADMIN，需登录）：
  - `keyword` 同时匹配 `employee_no` 与 `name`（PostgreSQL `ILIKE`，大小写不敏感，包含匹配）；
  - 仅返回 `enabled = true` 的启用员工（含在职、退休），按 `employee_no` 精确匹配优先、`name` 精确匹配优先、再按工号排序，最多 30 条；
  - 对 `%`、`_`、`\` 做了转义，按字面量匹配，不会变成通配符；
  - 返回员工数组：`id / employeeNo / name / gender / department / hireDate / leaveDate / employmentStatus / enabled`。
- 原有精确查询 `GET /api/v1/reimbursements/employees/lookup?employeeNo=xxx` 保持不变（用于选定员工后加载其子女列表与额度），接口权限不变。
- 改动文件：`backend/src/repositories/reimbursement.repository.js`、`backend/src/services/reimbursement.service.js`、`backend/src/controllers/reimbursement.controller.js`、`backend/src/routes/reimbursement.routes.js`。

## 二、前端改动

- `frontend/src/api/reimbursement.js`：新增 `searchEmployees(keyword)`。
- `frontend/src/views/ApplyView.vue`：
  - 审批角色工具栏的输入框占位改为「工号或姓名（支持模糊查询）」；
  - 点击【检索员工】（或回车）调用模糊检索：无结果显示提示；仅 1 条结果自动选定；多条结果在工具栏下方显示「检索结果（点击选择）」列表（显示工号、姓名、部门、在职状态），点击后再按工号加载员工与子女、额度并锁定为目标员工；
  - 选定后仍可按原流程填写/扫描发票，报销类型按身份过滤显示；
  - 页面上方提示文案同步更新为支持工号/姓名模糊检索。
- `frontend/src/utils/date.js`：新增 `defaultApplyDate(now = new Date())`；`ApplyView.vue` 的默认报销日期改用该函数。
- `frontend/tests/date.test.js`：新增 20 日边界与跨年、跨月用例（20 日当天取当月 20 日，21 日起取下月 20 日，12 月跨年到次年 1 月）。

无数据库结构变更、无新增依赖。

## 三、部署步骤（服务器 `C:\Apps\Medical`）

1. 覆盖以下文件（或解压更新包整包覆盖）：
   - `backend/src/repositories/reimbursement.repository.js`
   - `backend/src/services/reimbursement.service.js`
   - `backend/src/controllers/reimbursement.controller.js`
   - `backend/src/routes/reimbursement.routes.js`
   - `frontend/src/api/reimbursement.js`
   - `frontend/src/utils/date.js`
   - `frontend/src/views/ApplyView.vue`
   - `frontend/tests/date.test.js`（仅测试，可不部署）
   - `frontend/dist/`（更新包内已构建好，可直接替换整个目录）
2. **重启后端**（新增了接口，必须重启 Node 进程/Windows 服务）。
3. 前端可直接用包内 `frontend/dist` 覆盖，或在 `C:\Apps\Medical\frontend` 执行 `npm run build`；静态资源替换后让浏览器强制刷新（Ctrl+F5）。
4. 如 Nginx/IIS 有缓存请清理站点缓存。

## 四、验证

1. 管理员或 HR 账号登录 → 进入「报销申请」：
   - 输入工号片段（如后四位）或姓名片段（如「张」）→ 点击【检索员工】→ 下方出现检索结果列表（工号/姓名/部门/在职状态）；
   - 只命中 1 条时自动选中并提示「已选定员工：姓名（工号）」；
   - 输入不存在的关键词提示「未找到匹配的员工，请检查工号或姓名」；
   - 已停用员工不会被检索出来；退休员工可检索并用于退休人员分类报销；
   - 选中员工后填写/扫描匹配该员工本人或已登记子女的发票姓名 → 报销类型可选；额度按所选员工显示。
2. 报销日期默认值：
   - 系统日期为 2026-12-28（>20 日）→ 页面默认报销日期显示 `2027-01-20`；
   - 系统日期为某月 20 日或之前 → 显示当月 `-20`；21 日及以后 → 下月 `-20`。
3. 普通 EMPLOYEE 账号页面无检索员工栏，报销日期默认值规则同样生效。

## 五、回滚

还原上述后端 4 个文件并重启后端；还原前端源码并恢复旧 `frontend/dist`（或重新构建）。无数据影响。

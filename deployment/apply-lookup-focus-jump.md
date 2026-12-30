# 申请页代他人申请：员工检索与焦点跳转 —— 现状说明

> 适用角色：ADMIN / HR / FINANCE（可代他人提交报销申请）。本文由最新代码重新生成。

## 一、交互流程

1. 审批角色进入「报销申请」页，默认是「本人申请」（绿色标签）；普通 EMPLOYEE 账号不显示检索栏。
2. 在“代他人申请：工号或姓名”输入框输入关键字后回车或点击【检索员工】，调用 `GET /api/v1/reimbursements/employees/search?keyword=...`：
   - 仅返回 `enabled=true` 的账号（含在职、退休）；
   - `keyword` 同时匹配工号与姓名（`ILIKE` 包含匹配，`%`、`_`、`\` 已转义）；
   - 排序：工号精确匹配优先 → 姓名精确匹配优先 → 工号升序，最多 30 条。
3. 精准定位规则（`pickExactEmployee`）：
   - 工号完全一致（忽略大小写与首尾空格）优先自动选定；
   - 其次姓名完全一致且唯一时自动选定；
   - 仅 1 条结果时自动选定；
   - 多条且无精准匹配时，在下方展示“检索结果（点击选择）”列表（工号、姓名、部门、在职状态），点击后选定。
4. 选定员工后调用 `GET /api/v1/reimbursements/employees/lookup?employeeNo=...` 加载员工资料与子女，并刷新该员工年度额度；页面标签变为「代他人申请」。
5. **焦点跳转**：选定成功后检索框失焦，光标自动移至发票粘贴/扫码框（`parseText`），随后直接扫码或粘贴即可解析并插入最上面一行。
6. 选定失败（接口异常）时清空目标员工、保持焦点在检索框，便于修改后重试。
7. 点击【恢复本人】切回本人，清空检索条件与结果并刷新额度。

## 二、后端接口

| 接口 | 权限 | 说明 |
|---|---|---|
| `GET /api/v1/reimbursements/employees/search?keyword=` | HR/FINANCE/ADMIN | 模糊检索启用员工，返回数组（最多 30 条） |
| `GET /api/v1/reimbursements/employees/lookup?employeeNo=` | HR/FINANCE/ADMIN | 精确查启用员工及其子女（受 `children_visible` 参数控制），不存在返回 404 |

员工对象字段：`id / employeeNo / name / gender / department / hireDate / leaveDate / employmentStatus / enabled`；子女对象：`id / childName / gender / birthDate / enabled / disabledDate / status`。

## 三、代码位置

- 后端：`src/repositories/reimbursement.repository.js`（`searchEmployees`、`getEmployeeByNo`、`getChildren`）、`src/services/reimbursement.service.js`（`searchEmployeeList`、`getEmployeeLookup`）
- 前端：`frontend/src/views/ApplyView.vue`（`doLookup`、`chooseEmployee`、`pickExactEmployee`、`focusParseBox`、`revertToSelf`）、`frontend/src/api/reimbursement.js`

## 四、验证要点

1. 审批角色输入完整工号回车：自动选定该员工，光标跳至发票粘贴框；直接扫码可解析并插入首行。
2. 输入完整姓名回车：唯一匹配时自动选定并跳转；同名多人时展示结果列表，点击后跳转。
3. 输入模糊关键字命中多条：展示结果列表，不自动跳转；点击选定后跳转。
4. 输入不存在的关键字：提示“未找到匹配的员工”，焦点留在检索框。
5. 已停用员工不会被检索出来；退休员工可被检索并用于退休人员分类报销。
6. 选定员工后额度按所选员工展示，提交后申请单归属该员工。

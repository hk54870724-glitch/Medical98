# 子女停用起始日期规则 —— 现状说明

> 对应迁移：`backend/migrations/003_children_disable_date.sql`（`employee_children.disabled_date date`）。
> 本文由最新代码重新生成，描述子女“待停用 / 停用”及历史发票可用性规则。

## 一、数据与状态

`employee_children` 字段：`id`、`employee_id`（指向 `accounts.id`）、`child_name`、`gender`、`birth_date`、`enabled`、`disabled_date`。

子女状态由 `childDisableStatus(child, today)` 计算（后端 `utils/business.js`，前端 `utils/beneficiary.js` 保持同口径）：

| 状态 | 条件 | 含义 |
|---|---|---|
| `ACTIVE` | `enabled = true` | 正常可用 |
| `PENDING_DISABLE` | `enabled = false` 且 `disabled_date > 今天` | 待停用：停用起始日期尚未到达 |
| `DISABLED` | 其余（含 `disabled_date` 为空或 ≤ 今天） | 已停用 |

## 二、发票可用性规则

`childUsableForInvoice(child, invoiceDate)`：

- 启用中的子女：任何日期均可用；
- 已停用且设置 `disabled_date` 的子女：**发票日期严格早于停用起始日期**时可用；停用起始日期当天及之后不可用；
- 未设置 `disabled_date` 的停用子女：不可用。

申请分类（后端 `classify` / 前端 `resolveBeneficiaryType`）：

1. 员工为退休人员 → 直接判定 `RETIREE`；
2. 发票姓名 = 员工姓名 → `EMPLOYEE`；
3. 按姓名匹配员工名下子女（包含启用中与已设停用日期的子女）：
   - 匹配到多个可用子女 → `CHILD_NAME_AMBIGUOUS`；
   - 无可用子女但存在因日期停用的子女 → `CHILD_DISABLED`，提示停用起始日期与当前发票日期；
   - 存在停用子女但均无日期 → `CHILD_DISABLED`；
   - 无匹配 → `BENEFICIARY_NOT_MATCHED`；
4. 子女可用时再校验年度规则 `childYearAllowed`（男职工按 `male_child_year_rule`、女职工按 `female_child_year_rule`，默认奇数/偶数），不符合返回 `CHILD_YEAR_NOT_ALLOWED`。

## 三、管理端维护规则

- 停用子女必须指定停用起始日期：
  - `DELETE /api/v1/admin/children/:id`，请求体 `{ "disabledDate": "YYYY-MM-DD" }`，缺失返回 `DISABLE_DATE_REQUIRED`；
  - `PUT /api/v1/admin/accounts/:id` 的 `children` 数组中，`enabled=false` 的新停用子女必须带 `disabledDate`（历史上已停用且无日期的子女保持原样）。
- 启用子女（`POST /admin/children/:id/enable` 或更新时 `enabled=true`）：清空 `disabled_date`。
- 停用账号时自动停用其启用中的子女，`disabled_date = COALESCE(disabled_date, CURRENT_DATE)`。
- 账号更新保存子女时：先识别既有子女，仅更新归属当前账号的子女，防止跨账号修改。

## 四、前端展示

- 申请页子女标签：正常子女显示姓名；待停用子女显示“（待停用 自 YYYY-MM-DD 起）”。
- 申请页仅展示正常与待停用（`disabled_date > 今天`）的子女；历史已停用子女不再展示，但其停用日期之前的发票仍参与后端校验。
- 行内报销类型下拉与校验基于 `resolveBeneficiaryType`，与后端分类保持一致。

## 五、代码位置

- 后端：`src/utils/business.js`（`childDisableStatus`、`childUsableForInvoice`、`childYearAllowed`）、`src/services/reimbursement.service.js`（`classify`）、`src/services/admin.service.js`（`normalizeChildrenInput`、`deleteChild`、`enableChild`）
- 前端：`src/utils/beneficiary.js`、`src/views/ApplyView.vue`、`src/views/AdminAccountsView.vue`
- 测试：`backend/tests/business.test.js`、`frontend/tests/beneficiary.test.js`

## 六、验证步骤

1. 将某子女停用起始日期设为 `2026-06-01`（当前日期早于该日期）：管理端显示“待停用”，申请页可见该子女。
2. 使用发票日期 `2026-05-31`、姓名为该子女的发票提交：成功。
3. 使用发票日期 `2026-06-01` 及之后：前端禁止建行/选择类型，后端返回 `CHILD_DISABLED` 并提示停用日期。
4. 当前日期到达 `2026-06-01` 后，管理端状态变为“停用”，申请页不再展示该子女。

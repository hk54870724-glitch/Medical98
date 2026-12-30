# 子女停用起始日期规则修正（v17）

## 问题与根因

子女管理页点击【停用】并填写“停用起始日期”后：

- 后端保存为 `enabled=false, disabled_date=停用起始日期`；
- 申请页子女列表、后端分类查询（`getChildren`/`getChildByName`）只查询 `enabled=true` 的子女，导致**停用起始日期尚未到达时子女就立即消失**，该日期之前的发票也无法申请；
- 子女管理页只要 `enabled=false` 就显示“停用”，没有“待停用”状态。

## 修正后的业务规则

1. **状态判定**（按本地日期 `YYYY-MM-DD` 比较）：
   - `enabled=true` → 正常；
   - `enabled=false` 且 `disabled_date` 晚于今天 → **待停用**（页面显示“待停用（自YYYY-MM-DD起）”）；到达/超过起始日期后显示“停用（自YYYY-MM-DD起）”；
   - `enabled=false` 且无停用起始日期 → 停用。
2. **发票可申请判定**：
   - 启用子女：正常申请；
   - 已设置停用起始日期的子女：**发票日期严格早于停用起始日期**的仍可申请（包括起始日期已过的历史发票）；发票日期等于或晚于起始日期不可申请，后端返回 `CHILD_DISABLED` 并提示停用起始日期与当前发票日期；
   - 未设置停用起始日期的停用子女：不可申请。
3. **停用接口**：`DELETE /api/v1/admin/children/:id` 必须传合法的 `disabledDate`（`YYYY-MM-DD` 且为真实日期），否则返回 422；停用后列表/申请上下文返回 `disabled_date` 与 `status`（`ACTIVE` / `PENDING_DISABLE` / `DISABLED`）。

## 代码改动

### 后端

- `backend/src/utils/business.js`：新增 `childUsableForInvoice(child, invoiceDate)`、`childDisableStatus(child, today)`。
- `backend/src/repositories/reimbursement.repository.js`：
  - `getChildren` 改为 `enabled = true OR disabled_date IS NOT NULL`（带出已设停用起始日期的子女供申请页校验历史发票）；
  - 新增 `getChildrenByName` 返回全部同名子女，由分类逻辑按发票日期判定。
- `backend/src/services/reimbursement.service.js`：
  - `mapChild` 增加 `disabledDate`、`status`；
  - `classify` 改为按发票日期筛选可用子女，新增 `CHILD_DISABLED` 错误（含停用起始日期与发票日期说明）；
  - `createApplication` 先校验发票日期再分类。
- `backend/src/services/admin.service.js`：`deleteChild` 强制校验停用起始日期；`listChildren` / 子女增改 / 启停用返回 `status`。

### 前端

- `frontend/src/utils/beneficiary.js`：
  - 新增 `childDisabledDateOf`、`matchedChildren`、`isChildUsableForInvoice`；
  - `resolveBeneficiaryType`、`validateInvoiceRelation` 支持按发票日期判定，增加 `CHILD_DISABLED` 结果（起始日期前后判断、未提供发票日期的停用子女拒绝创建申请行）。
- `frontend/src/views/ApplyView.vue`：
  - 身份判定与解析校验传入发票日期；监听发票日期变化，自动重新约束报销类型并提示；
  - 报销类型占位与提示增加“子女自YYYY-MM-DD起停用，发票日期须早于该日期”；
  - 申请页子女标签展示待停用子女（橙色标签“（待停用 自YYYY-MM-DD起）”），已过起始日期的历史停用子女不在标签中展示但仍参与旧发票校验。
- `frontend/src/views/AdminEmployeesView.vue`：
  - 子女状态列按规则显示“正常 / 待停用（自…起）/ 停用（自…起）”；
  - 停用弹窗增加规则说明；确认后根据起始日期提示“已标记为待停用”或“子女已停用”。

### 测试

- 新增/补充 `frontend/tests/beneficiary.test.js`、`backend/tests/business.test.js` 用例。
- 前端测试 46/46 通过、`vite build` 通过；后端测试 71/71 通过、lint 通过。
- 临时 PostgreSQL 17 验证：停用缺日期/非法日期被拒；标记停用后 `listChildren`/上下文/员工检索带出 `disabledDate` 与状态；起始日期前发票申请成功、当天及之后返回 `CHILD_DISABLED`；重新启用后清除日期并可正常申请。

## 部署步骤（无数据库变更、无新增依赖）

1. 覆盖后端文件并**重启后端**：
   - `backend/src/utils/business.js`
   - `backend/src/repositories/reimbursement.repository.js`
   - `backend/src/services/reimbursement.service.js`
   - `backend/src/services/admin.service.js`
2. 覆盖前端文件 `frontend/src/utils/beneficiary.js`、`frontend/src/views/ApplyView.vue`、`frontend/src/views/AdminEmployeesView.vue`，并用包内 `frontend/dist` 替换（或自行 `npm run build`）。
3. 浏览器 `Ctrl+F5` 强制刷新后验证：子女管理点击【停用】选择晚于今天的起始日期 → 状态显示“待停用（自…起）”；该日期前发票可正常解析与提交；起始日期当天及之后的发票被拒绝并提示原因；到达起始日期后状态自动显示“停用（自…起）”。

# 审批页按条件筛选、批量处理与金额汇总

## 变更内容

### 后端
- `GET /api/v1/reimbursements/approvals/pending` 新增筛选参数：
  - `yearId`：报销年度 ID
  - `applyDate`：报销日期（`YYYY-MM-DD` 精确匹配）；同时兼容 `applyDateStart` / `applyDateEnd` 区间
  - `employeeKeyword`：员工工号或姓名模糊匹配（`ILIKE`，已转义 `%`、`_`、`\`）
  - 保留原 `employeeNo`（精确工号）、`department`、`applicationNo` 参数
- 待审批列表统一返回 `summary`：筛选结果总条数、发票总额、个人自付合计、报销金额合计（按全部筛选结果统计，不受分页影响）。
- 新增 `GET /api/v1/reimbursements/approvals/options`：返回全部报销年度选项供审批页筛选。
- `POST /api/v1/reimbursements/approvals/batch-approve`、`batch-reject` 支持两种模式：
  - 原模式：`{ items: [{ detailId }] }`（按勾选行批量处理）
  - 新模式：`{ filter: { yearId, applyDate, employeeKeyword } }`（按筛选条件处理当前全部待审批明细）
  - 按筛选条件批量处理必须至少设置一个条件，单次上限 1000 条，超出提示缩小范围；逐条使用 SAVEPOINT，单条失败不影响其他条，返回每条成功/失败结果。
- 列表与按条件批量使用同一筛选口径函数 `buildPendingFilter`，避免筛选与处理范围不一致。
- 参数校验：非法年度、日期格式返回 422 `INVALID_FILTER`；空筛选条件返回 422 `FILTER_REQUIRED`。

### 前端（审批页）
- 新增筛选栏：报销年度下拉、报销日期、员工工号/姓名模糊输入，支持【查询】【重置】。
- 批量操作：
  - 保留按勾选行【批量通过（已选）】【批量驳回（已选）】与【全选当前页】。
  - 新增【按筛选条件批量通过】【按筛选条件批量驳回】，仅设置筛选条件且有结果时可用；点击后弹出确认框显示待处理条数、个人自付合计、报销金额合计，确认后按当前筛选条件处理全部待审批明细，处理结果提示成功/失败数量与首个失败原因。
- 金额汇总栏实时显示：
  - 筛选结果：条数、发票总额、个人自付合计、报销金额合计
  - 当前勾选：条数、已选个人自付合计、已选报销金额合计
- 表格新增显示报销年度列，员工显示“姓名（工号）”，金额列格式化为两位小数。

## 验证

- 后端测试 69/69 通过、`npm run lint` 通过。
- 临时 PostgreSQL 17 实测通过：
  - 年度、报销日期、员工工号/姓名、组合筛选与汇总金额正确；
  - 非法日期/年度、空筛选条件、空明细报错符合预期；
  - 按日期批量通过、按员工批量驳回、按明细列表批量驳回均成功；处理后待审批条数与汇总金额同步更新。
- 前端测试 40/40 通过，`vite build` 通过（已包含最新 `frontend/dist`）。
- 无数据库结构变更、无新增依赖。

## 部署步骤（服务器 `C:\Apps\Medical`）

1. 覆盖后端文件并**重启后端**（新增接口与批量参数需重启生效）：
   - `backend/src/services/reimbursement.service.js`
   - `backend/src/controllers/reimbursement.controller.js`
   - `backend/src/routes/reimbursement.routes.js`
2. 覆盖前端文件及静态资源：
   - `frontend/src/api/reimbursement.js`
   - `frontend/src/views/ApprovalView.vue`
   - `frontend/dist`（包内已构建）
3. 浏览器 `Ctrl+F5` 强制刷新。
4. 验证：
   - 审批页按年度/报销日期/员工筛选，列表与汇总栏金额随筛选变化，翻页汇总保持为全部筛选结果合计；
   - 勾选行批量通过/驳回正常；
   - 设置筛选条件后点击【按筛选条件批量通过/驳回】，确认框显示条数与金额合计，处理后列表与汇总刷新。

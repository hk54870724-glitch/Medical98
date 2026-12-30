# 审批待办：筛选、汇总与批量处理 —— 现状说明

> 本文由最新代码重新生成。接口筛选口径、汇总与批量能力如下；前端审批页当前以树状清单呈现（见 `approval-tree-list.md`）。

## 一、待审批列表接口

`GET /api/v1/reimbursements/approvals/pending`（需登录，HR / FINANCE / ADMIN）：

| 参数 | 说明 |
|---|---|
| `yearId` | 报销年度 ID（整数） |
| `applyDate` | 报销日期精确匹配（`YYYY-MM-DD`） |
| `applyDateStart` / `applyDateEnd` | 报销日期区间（`YYYY-MM-DD`） |
| `employeeNo` | 员工工号精确匹配 |
| `employeeKeyword` | 工号或姓名模糊匹配（`ILIKE`，`%`、`_`、`\` 已转义） |
| `department` | 部门精确匹配 |
| `applicationNo` | 申请单号精确匹配 |

- 不分页，返回符合条件的全部待审批明细，最多 5000 条（`MAX_PENDING_DETAILS`）；超出时 `truncated=true`，`total` 与 `summary` 仍为全量统计。
- 排序：年度倒序 → 报销日期倒序 → 员工工号升序 → 申请单倒序 → 明细倒序。
- 返回结构：`{ items, total, truncated, maxDetails, summary: { total, invoiceAmount, selfPaid, reimbursementAmount } }`。
- 非法年度/日期格式返回 422 `INVALID_FILTER`。

`GET /api/v1/reimbursements/approvals/options`：返回全部年度选项 `[{ id, yearNo, status }]`，按年度倒序。

## 二、批量审批接口

`POST /api/v1/reimbursements/approvals/batch-approve`、`POST /api/v1/reimbursements/approvals/batch-reject`（HR / FINANCE / ADMIN）：

- 按勾选明细：`{ "items": [{ "detailId": 123 }, ...] }`
- 按筛选条件：`{ "filter": { "yearId": ..., "applyDate": ..., "employeeKeyword": ..., ... } }`（条件口径与 `pending` 列表完全一致，复用 `buildPendingFilter`；至少需要一个有效条件，否则 422 `FILTER_REQUIRED`）
- 单次上限 1000 条，超出返回 422 `BATCH_TOO_LARGE`。
- 逐条 `SAVEPOINT` 处理：单条失败仅回滚该条，返回 `[{ detailId, success, code?, message? }]`。
- 批量通过/驳回沿用单条审批的全部校验（见“审批规则”）：额度复核、审批修正、不可审批自己提交的单据等。

## 三、前端审批页（`frontend/src/views/ApprovalView.vue`）

- 筛选栏：报销年度、报销日期（精确）、员工工号/姓名（模糊），【查询】【重置】。
- 汇总：顶部显示筛选结果汇总（条数、发票金额、个人自付、报销金额）；勾选后显示已选汇总。
- 树状清单：年度 → 报销日期 → 员工 → 申请单 → 明细，每层带条数与三项金额；节点可展开/收起，提供【展开全部】【收起全部】；勾选父节点联动其下全部明细（半选状态）。
- 批量操作：
  - 每个分组节点行提供【本层通过】【本层驳回】（处理该层下全部待审批明细，确认框显示条数与金额合计）；
  - 顶部提供按勾选明细的批量通过/驳回（支持跨层级勾选）；
  - 单条明细行提供【通过】【驳回】（可做审批修正：个人自付、同分类报销类型、报销年月、备注）。

## 四、代码位置

- 后端：`src/services/reimbursement.service.js`（`buildPendingFilter`、`pendingApprovals`、`resolveBatchTargets`、`runBatch`、`approvalOptions`）、`src/controllers/reimbursement.controller.js`、`src/routes/reimbursement.routes.js`
- 前端：`src/views/ApprovalView.vue`、`src/utils/approvalTree.js`、`src/api/reimbursement.js`

## 五、验证

- 按年度/报销日期/员工关键字组合筛选，列表与汇总金额正确；
- 非法日期/年度、空明细报错符合预期；
- 按节点（日期层/员工层）批量通过、按勾选明细批量驳回均成功，处理后待审批条数与汇总同步更新；
- 批量中混入已处理明细时，该条返回失败原因，其余条仍成功；
- 勾选超过 1000 条时提示缩小范围。

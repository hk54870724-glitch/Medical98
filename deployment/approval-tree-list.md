# 审批清单树状层级显示与各层金额汇总 —— 现状说明

> 本文由最新代码重新生成。审批页（待审批清单）按 5 层树状展示，每层带金额汇总并支持本层批量处理。

## 一、树状层级

清单按 5 层展示，每一层均可展开/收起：

1. **报销年度**：如 `2026年度`
2. **报销日期**：如 `2026-12-20`
3. **员工**：如 `张三（E001 / 财务部）`
4. **申请单**：如 `申请单 BX2026...`
5. **发票明细**：发票姓名（或发票号码），对应单条待审批明细

排序规则（`frontend/src/utils/approvalTree.js`）：年度倒序 → 报销日期倒序 → 员工工号/姓名升序 → 申请单倒序 → 明细倒序。
页面提供【展开全部】【收起全部】；查询/刷新后默认展开（由 `collectGroupKeys` 控制）。

## 二、各层金额汇总

每个分组节点行（年度、报销日期、员工、申请单）显示该层及其全部下级的：

- 明细条数（`count`）
- 发票总额（`invoiceAmount`）
- 个人自付合计（`selfPaid`）
- 报销金额合计（`reimbursementAmount`）

页面顶部另保留“筛选结果汇总”（按筛选条件全量统计，来自接口 `summary`）与“已选汇总”（当前勾选明细的条数、发票总额、个人自付、报销金额）。
勾选框支持层级联动：勾选父级即勾选其下全部明细，部分勾选显示半选状态。

## 三、各层批量处理

- 每个分组节点行提供【本层通过】【本层驳回】，处理该层下全部待审批明细；确认弹窗显示该层条数与三项金额合计。
- 顶部保留按勾选明细的批量通过/驳回（支持跨层级勾选）。
- 单条明细行仍提供【通过】【驳回】。
- 单次批量上限 1000 条，超过时提示先筛选缩小范围；逐条使用独立保存点，单条失败不影响其余明细。

## 四、接口

`GET /api/v1/reimbursements/approvals/pending`（HR / FINANCE / ADMIN）：

- 不分页，返回满足筛选条件的全部待审批明细（上限 5000 条），按上述顺序排序。
- 响应：`{ items, total, truncated, maxDetails, summary }`；`truncated=true` 表示超过 5000 条仅返回前 5000 条，页面给出提示并保留全量汇总。
- 明细的 `detailId`、`applicationId` 统一返回数字类型。
- 批量接口 `batch-approve` / `batch-reject` 兼容 `{ items:[{detailId}] }`（树节点批量即传该节点下明细 ID）与 `{ filter }` 两种方式。

## 五、涉及文件

- `frontend/src/utils/approvalTree.js`：`buildApprovalTree`（建树与各层累计）、`collectGroupKeys`（展开键）、`collectLeafIds`（明细 ID 收集）
- `frontend/src/views/ApprovalView.vue`：树状表格、层级汇总、层级勾选与各层批量处理
- `backend/src/services/reimbursement.service.js`：`pendingApprovals`（全量返回与排序）、`mapPendingDetail`（数字 ID）
- 测试：`frontend/tests/approvalTree.test.js`

## 六、验证

1. 进入「审批」页：清单按年度 → 报销日期 → 员工 → 申请单 → 明细展示，各层节点显示条数与三项金额。
2. 筛选后树结构与汇总同步变化；超过 5000 条时页面提示已截断。
3. 点击节点【本层通过】【本层驳回】或勾选后批量处理，处理结果与剩余待审批汇总正确。
4. 展开/收起全部、层级勾选半选状态正常。

# 审批记录（只读查询）—— 现状说明

> 本文由最新代码重新生成，替代旧版更新包说明。当前提供只读接口 `GET /api/v1/reimbursements/approvals/history` 与管理端「审批记录」页面。

## 一、接口

`GET /api/v1/reimbursements/approvals/history`（需登录，HR / FINANCE / ADMIN；`EMPLOYEE` 返回 403）

| 参数 | 说明 |
|---|---|
| `yearId` | 报销年度 ID（整数） |
| `importBatchNo` | 导入批次号（迁移导入明细，如 `MIG-20261223-A2026`） |
| `operatorUserId` | 审批人账号 ID（整数） |
| `operatorUsername` | 审批人用户名（精确） |
| `action` | `APPROVE` / `REJECT` / `EDIT`（自动转大写） |
| `applicationNo` | 申请单号（`ILIKE` 包含匹配） |
| `employeeNo` | 员工工号（`ILIKE` 包含匹配） |
| `page` / `pageSize` | 页码（≥1）与每页条数（1～500，默认 20） |

返回：

```json
{
  "items": [{
    "id": 1, "detailId": 1, "applicationId": 1, "applicationNo": "...",
    "yearId": 1, "yearNo": 2026, "applyDate": "2026-01-20", "applicationStatus": 1,
    "employeeNo": "...", "employeeName": "...", "department": "...",
    "invoiceName": "...", "invoiceNo": "...", "invoiceDate": "...",
    "totalAmount": 0, "selfPaid": 0, "reimbursementRate": 0.9, "reimbursementAmount": 0,
    "importBatchNo": null, "action": "APPROVE",
    "beforeReimbursementAmount": null, "afterReimbursementAmount": 0,
    "operatorUsername": "...", "operatorRole": "ADMIN", "remark": "", "createdAt": "..."
  }],
  "page": 1, "pageSize": 20, "total": 0, "totalPages": 0,
  "summary": { "approvals": 0, "applications": 0, "details": 0, "reimbAmount": 0 }
}
```

- 汇总口径：`approvals` 为记录条数；`applications` 为去重申请单数；`details` 为去重明细数；`reimbAmount` 按**去重后的明细**求和 `reimbursement_amount`，避免同一明细多次审批动作重复累计。
- 只读：不修改业务数据、不写 `operation_logs`。
- 依赖迁移 `005_approval_history_columns.sql` 补齐的列：`reimbursement_details.import_batch_no`、`legacy_row_ref`、`year_id`（外键），`invoice_registry.import_batch_no`，以及 `source_type` 允许 `IMPORT`。

## 二、页面

- 路由：`/admin/approval-history`（仅 ADMIN），顶部菜单「审批记录」。
- 文件：`frontend/src/views/ApprovalHistoryView.vue`。
- 筛选栏：年度、导入批次号、审批人用户名、申请单号、员工工号；【查询】【重置】。
- 统计卡片：审批记录数、涉及申请单数、涉及明细数、报销金额合计。
- 表格列：申请单号、年度、员工（工号 + 姓名）、发票姓名、发票号码、发票日期、报销日期、金额（发票总额/个人自付/报销金额/比例）、审批动作、审批前后报销金额、审批人（用户名 + 角色）、备注、审批时间；分页显示。
- 日期列由 `formatDate` 显示为 `YYYY-MM-DD`，审批时间由 `formatDateTime` 显示为 `YYYY-MM-DD HH:mm:ss`。

## 三、权限

| 角色 | 接口 | 页面 |
|---|---|---|
| ADMIN | 200 | 可访问 |
| HR / FINANCE | 200 | 页面仅 ADMIN，访问被路由拦截 |
| EMPLOYEE | 403 | 不可访问 |
| 未登录 | 401 | 跳转登录页 |

## 四、验证

1. ADMIN 登录后进入「审批记录」，按年度/批次/审批人/申请单号/工号组合筛选，列表与统计卡片一致。
2. 同一明细有 `EDIT` + `APPROVE` 两条记录时，`summary.reimbAmount` 不重复累计（按去重明细求和）。
3. EMPLOYEE 调用接口返回 403；未登录返回 401。
4. 页面时间按浏览器本地时区显示，不出现 `T16:00:00.000Z` 形式的日期。

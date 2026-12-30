# 日期格式统一为 YYYY-MM-DD —— 现状说明

> 本文由最新代码重新生成。数据库 `date` 列本身即 `YYYY-MM-DD`，无须 DDL 变更。
> 核心原则：后端所有 `date` 列统一按文本 `YYYY-MM-DD` 返回；前端所有日期列统一经 `formatDate()` / `formatDateTime()` 展示。

## 一、实现方式

### 后端

| 位置 | 说明 |
|---|---|
| `src/db/pool.js` | 注册 pg 类型解析器 `types.setTypeParser(1082, value => value)`：`DATE` 列原样返回 `YYYY-MM-DD` 文本，避免 `pg` 默认解析为本地零点的 JS `Date` 后序列化成 UTC ISO 串（东八区会跨日） |
| `src/services/reimbursement.service.js` | `localYmd()` 用服务器本地日期生成 `currentDate`；SQL 中 `to_char(ra.apply_date,'YYYY-MM-DD')` 输出文本日期 |
| `src/services/parser.service.js` | 票面日期归一化：`2023年4月5日`、`2023/4/5`、`2023.4.5` → `2023-04-05`，并校验为真实日期，无法识别时返回空串由人工填写 |
| `src/utils/storage.js` | `localDateStamp()` 用本地日期生成 `YYYYMMDD` 目录名，避免 UTC 跨日 |

### 前端

| 位置 | 说明 |
|---|---|
| `src/utils/date.js` | `formatDate`（`YYYY-MM-DD`）、`formatDateTime`（`YYYY-MM-DD HH:mm:ss`）、`defaultApplyDate`（默认报销日期：>20 日取下月 20 日） |
| 各页面（`ApplyView`、`MyApplicationsView`、`ApprovalView`、`ApprovalHistoryView`、`AdminAccountsView` 等） | 日期列统一使用 `formatDate`，时间列使用 `formatDateTime`；日期选择器 `value-format="YYYY-MM-DD"` |

## 二、接口字段表现

| 字段类型 | 返回示例 |
|---|---|
| `date` 列（`invoiceDate`、`applyDate`、`hireDate`、`leaveDate`、`birthDate`、`disabledDate`、`invoiceStartDate`、`invoiceEndDate` 等） | `"2026-01-01"` |
| `timestamptz` 列（`createdAt`、`submittedAt` 等） | ISO 时间串，前端 `formatDateTime` 按本地时区展示为 `2026-12-23 10:00:00` |
| `null` 日期 | `null` |

## 三、测试

`frontend/tests/date.test.js`：`formatDate`/`formatDateTime` 文本与 ISO 处理、`defaultApplyDate` 的 20 日边界、跨月、跨年用例。

## 四、验证

1. 接口返回中日期字段均为 `YYYY-MM-DD`，不出现 `T16:00:00.000Z`。
2. 审批记录、我的申请、员工账号页面日期列显示为 `YYYY-MM-DD`。
3. 申请页默认报销日期：2026-12-28 → `2027-01-20`；2026-12-20 → `2026-12-20`。
4. 发票日期校验（年度范围、入职/离职日期）行为不变。

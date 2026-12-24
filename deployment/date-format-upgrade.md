# 日期格式统一为 YYYY-MM-DD —— 更新说明

> 适用项目：Medical98 企业医药费报销系统（Node.js + Express + PostgreSQL / Vue3 + Vite）
> 数据库：**无需任何 DDL / 数据变更**，库里的 `date` 列本来就是 `YYYY-MM-DD`，无需重跑迁移脚本
> 根因与修复：后端把 PostgreSQL `date` 列交给 `pg` 默认解析成 JS `Date`（本地零点），
> `res.json` 序列化后变成 UTC ISO 串（如 `2021-12-31` 在东八区输出成 `2021-12-30T16:00:00.000Z`，既带时间又跨日）。
> 修复方式：后端把 `date` 列统一按文本 `YYYY-MM-DD` 返回；前端所有日期列统一走 `formatDate()` 展示。

## 一、改动文件清单

### 后端

| 相对路径 | 类型 | 说明 |
|---|---|---|
| `backend/src/db/pool.js` | 修改 | 注册 pg 类型解析器：`DATE(1082)` 原样返回 `YYYY-MM-DD` 文本（全局生效，所有接口一致） |
| `backend/src/services/reimbursement.service.js` | 修改 | `/context` 的 `currentDate` 改用本地日期（原来用 UTC 日期，凌晨 0~8 点会差一天） |
| `backend/src/services/parser.service.js` | 修改 | 发票票面日期归一化为补零并校验后的 `YYYY-MM-DD`（`2023年4月5日` → `2023-04-05`） |
| `backend/src/utils/xlsx.js` | 修改 | `toYmd()` 对已是 `YYYY-MM-DD` 的文本直接返回，避免二次时区换算跨日 |

### 前端

| 相对路径 | 类型 | 说明 |
|---|---|---|
| `frontend/src/utils/date.js` | **新增** | 统一日期工具：`formatDate`（`YYYY-MM-DD`）、`formatDateTime`（`YYYY-MM-DD HH:mm:ss`） |
| `frontend/src/views/ApprovalHistoryView.vue` | 修改 | 发票日期/报销日期用 `formatDate`；审批时间用 `formatDateTime`（新增“报销日期”列） |
| `frontend/src/views/ApprovalView.vue` | 修改 | “报销年月”改为“报销日期”，按 `YYYY-MM-DD` 展示；“发票日期”复用统一工具 |
| `frontend/src/views/MyApplicationsView.vue` | 修改 | “报销月”（`YYYY年MM月`）改为“报销日期”（`YYYY-MM-DD`） |
| `frontend/src/views/AdminEmployeesView.vue` | 修改 | 入职/离职日期、子女出生日期/停用日期按 `YYYY-MM-DD` 展示；编辑回填也走统一格式 |

### 测试与文档

| 相对路径 | 说明 |
|---|---|
| `frontend/tests/date.test.js` | 新增日期格式化单元测试 |
| `deployment/date-format-upgrade.md` | 本说明 |

接口返回字段变化（仅日期字段的字符串格式，字段名不变）：

| 字段 | 修改前（东八区） | 修改后 |
|---|---|---|
| `invoiceDate` / `applyDate` / `hireDate` / `leaveDate` / `birthDate` / `disabledDate` / `invoiceStartDate` / `invoiceEndDate` 等 `date` 列 | `2021-12-30T16:00:00.000Z` | `2021-12-31` |
| `createdAt`（时间戳 `timestamptz`，如审批记录的 `createdAt`） | `2026-12-23T02:00:00.000Z` | 保持 ISO（前端 `formatDateTime` 按本地时区显示为 `2026-12-23 10:00:00`） |

> 字段名、数据类型语义、金额与业务逻辑均未改变；`null` 日期仍为 `null`。

## 二、更新前准备

1. 备份部署目录（`C:\Apps\Medical`）与前端静态站点目录；本次无数据库变更，可按常规做一次逻辑备份。
2. 建议低峰操作，后端重启期间约数秒不可用。

## 三、更新步骤（Windows 服务器示例）

```powershell
$ts = Get-Date -Format yyyyMMdd_HHmm
Copy-Item -Recurse "C:\Apps\Medical" "C:\Apps\Medical_bak_$ts"
```

1. 将更新包中的文件按相对路径覆盖到 `C:\Apps\Medical`（或直接用包内整目录覆盖源码，不含 `node_modules`）。
2. 前端任选其一：
   - 直接用更新包内的 `frontend/dist/` 覆盖前端静态站点目录（Nginx/IIS 站点根目录）；
   - 或在 `C:\Apps\Medical\frontend` 执行 `npm run build` 后把新 `dist` 发布到静态站点。
3. 后端：本次未新增依赖，无需 `npm ci`；在 `C:\Apps\Medical\backend` 执行
   `node --check src/db/pool.js` 等语法检查后，重启后端服务（NSSM / PM2 / Windows 服务）。

## 四、验证清单

1. 打开管理端「审批记录」：筛选 2026 年 + `MIG-20261223-A2026` + `mig_approver`，发票日期列显示 `YYYY-MM-DD`（如 `2021-12-31`），审批时间显示 `YYYY-MM-DD HH:mm:ss`，不应再出现 `T16:00:00.000Z`。
2. 打开「我的申请」：报销日期列为 `YYYY-MM-DD`（原为 `YYYY年MM月`）。
3. 打开「员工管理」：入职/离职日期、子女出生日期/停用日期均为 `YYYY-MM-DD`，点“编辑”回填正常、保存成功。
4. 浏览器开发者工具查看接口返回：`/api/v1/reimbursements/context` 中 `defaultYear.invoiceStartDate = "2026-01-01"`、`currentDate = "YYYY-MM-DD"`；`/reimbursements/approvals/pending` 的 `applyDate`、`invoiceDate` 均为 `YYYY-MM-DD`。
5. 冒烟：正常提交一张报销申请、审批通过一张待审批单，确认日期校验（发票日期在年度范围内、不早于入职日期等）与页面展示正常。

## 五、回滚

用备份目录还原 `C:\Apps\Medical` 与前端静态站点，重启后端即可；数据库无需回滚（本次未改库）。

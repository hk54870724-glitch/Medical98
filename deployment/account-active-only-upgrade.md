# 账号管理查询、仅在职员工账号与账号导入修复 —— 升级说明

本次变更解决三个问题：

1. 管理端「账号管理」页面缺少查询条件；
2. 账号中混入了退休/离职员工（账号应只归属在职员工）；
3. 程序自带的主数据 Excel 导入（员工账号 Sheet / 自动建号）存在多处缺陷。

## 一、账号管理页面增强（前端 + 后端）

- 后端 `GET /api/v1/admin/users` 支持查询参数并分页：
  - `keyword`：用户名 / 工号 / 姓名模糊匹配；
  - `roleCode`：EMPLOYEE / HR / FINANCE / ADMIN；
  - `enabled`：true / false（账号状态）；
  - `employeeStatus`：ACTIVE / RESIGNED / RETIRED（员工状态）；
  - `page` / `pageSize`（默认 1 / 20，最大 200）。
  返回 `{ items, page, pageSize, total, totalPages }`，每条记录附带 `employee_no / employee_name / employment_status / employee_enabled`。
- 前端「账号管理」新增查询栏：关键词输入框（回车即查）、角色、账号状态、员工状态、查询/重置按钮；表格改为服务端分页，并显示“员工状态”“最近登录”列。
- 「绑定员工」下拉仅加载在职且启用的员工（`GET /admin/employees?activeOnly=true`）。

## 二、账号仅归属在职员工（前后端 + 导入导出）

- 员工绑定校验（新增账号、修改账号、启用账号）统一要求：`employment_status = 'ACTIVE' AND enabled = true`；退休、离职、已停用员工会返回 422 与明确中文提示。
- 主数据 Excel 导入：
  - 只为“在职且启用”的员工自动建号；
  - 退休/离职/停用员工不建号；其已有的 `EMPLOYEE` 账号会被停用（不删除）；
  - 「员工账号」Sheet 中对应非在职员工的行会被忽略并给出提示；
  - 导入预览与结果统计新增“停用（非在职员工）/无变化”，与实际写库一致。
- 主数据导出（Excel）：「员工账号」Sheet 只导出管理类账号与在职且启用员工的 `EMPLOYEE` 账号，排除非在职员工账号，保证导出文件再导入一致。

## 三、账号信息导入（主数据 Excel 导入）已修复的 bug

| 问题 | 修复 |
|---|---|
| 自动建号未判断在职状态，退休/离职员工也会被建号 | 只对 `ACTIVE` 且 `enabled` 员工建号；非在职员工已有账号自动停用 |
| 预览未考虑「员工账号」Sheet 的角色/启用覆盖，且与实际写库口径不一致 | 预览与写库共用同一套“在职员工账号目标”规则，预览显示停用项 |
| 账号 Sheet 同一用户名重复出现时后行静默覆盖前行 | 解析阶段报错“用户名在文件中重复”并拦截 |
| 账号 Sheet 每行单独填写的初始密码未校验密码策略 | 解析阶段按统一密码策略校验并报错（默认 ≥8 位，可选强密） |
| 仅出现在账号 Sheet 的 EMPLOYEE 行可绑定非在职/不存在员工，或生成 `employee_id` 为空的员工账号 | 写库前回查员工必须存在且在职启用，否则跳过并计数；预览给出警告 |
| 员工转为退休/离职后已有账号不会停用 | 导入员工 Sheet 时自动停用其已有 `EMPLOYEE` 账号 |
| 导入结果统计“更新”包含无变化账号，与预览不一致 | 仅在角色/绑定/启用发生变化（或重置密码）时计为更新，其余计为无变化 |

## 四、历史数据清理（已在库中的退休/离职员工账号）

脚本目录：`account_batch/`（连接目标库后按顺序执行，建议先备份数据库）：

1. `01_accounts_precheck.sql`：只读预检，第 10/10.1 段列出不符合“只在职员工”的账号数量与样例；
2. `04_accounts_cleanup_inactive.sql`：单事务清理——从未被审批记录引用的非在职员工账号直接删除；已被 `approval_records` 引用而无法删除的仅停用（保留审计关联）；管理类账号不受影响；带断言；
3. `03_accounts_postcheck.sql`：复核 `missing_accounts = 0`、`inactive_enabled_accounts = 0`；
4. 如需撤销清理：`94_accounts_cleanup_inactive_rollback.sql`。

`02_accounts_apply.sql` 也已同步更新为“仅在职且启用员工建号”，并会自动停用非在职员工的已有账号，可安全重复执行。

## 五、部署步骤

1. 备份数据库。
2. 覆盖服务器 `C:\Apps\Medical` 的 `backend` / `frontend` 源码（无新增依赖、无 DDL 变更）。
3. 前端构建或直接用包内 `frontend/dist` 替换静态站点目录（`cd C:\Apps\Medical\frontend && npm run build`）。
4. 重启后端服务。
5. 执行历史账号清理：`account_batch/01_accounts_precheck.sql` → `04_accounts_cleanup_inactive.sql` → `03_accounts_postcheck.sql`（Navicat 整段执行即可，脚本会自动识别业务表所在 schema）。
6. 验证：
   - 「账号管理」按员工状态=退休/离职筛选应为 0 条（清理后）；
   - 新增账号时绑定员工下拉不再出现退休/离职员工；
   - 用旧导出文件 dry-run 导入，预览中非在职员工账号显示“~ 停用非在职员工账号 …”且不新建。

## 六、验证记录

后端测试 69/69 通过；前端测试 26/26 通过、`vite build` 成功。使用临时 PostgreSQL 17（已停止清理）验证：
- 接口：`/admin/users` 各筛选/分页/非法参数 422、`/admin/employees?activeOnly=true`、绑定退休/停用员工 422、启用退休员工账号 422；
- 导入：导出过滤非在职账号；dry-run 与 apply 计数一致（新增 1、停用 1、无变化 2、跳过 1）；弱密码/重复用户名被拦截；
- SQL：public 与 `medical` 非 public schema 下 01/02/03/04/94/90 全部通过，04 清理（删除未引用账号、停用被引用账号）、幂等重跑、94 回滚恢复均符合预期。

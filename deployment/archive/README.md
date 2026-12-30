# 归档脚本说明

## import-20261230-backup.mjs

- **用途**：2026-12-30 针对 `20261230backup.xlsx`（`Data` 工作表）做一次性历史已报销数据补录，清空业务表（保留 `accounts`、`employee_children`、`reimbursement_types`、`reimbursement_years`），按员工+报销日期归并申请单，写入 `reimbursement_applications`、`reimbursement_details`、`invoice_registry`、`approval_records`、`operation_logs`。
- **口径**：批次号 `MIG-20261223-A2026`、年度 2026、审批账号 `mig_approver`；员工按档案状态判定 `RETIREE`，发票号非 10 位、未来日期、离职后提交、停用子女历史报销等按原确认口径保留并写入备注。
- **状态**：一次性脚本，已从 `backend/scripts/` 归档到此目录，不再纳入 `package.json` 的 npm scripts。
- **依赖与运行**：依赖 `backend/.env` 与 `backend/node_modules`（exceljs、pg），需先完成部署与数据库初始化；执行时会在事务内 `TRUNCATE` 业务表，**请务必先备份数据库，仅限历史迁移场景使用**。

```bat
node deployment\archive\import-20261230-backup.mjs D:\path\to\20261230backup.xlsx
```

# deployment 文档索引（基于最新代码）

本目录为部署、验收与功能说明文档，全部按当前仓库最新代码重新生成。若文档描述与代码不一致，以代码为准。

## 一、部署与验收

| 文档 | 内容 |
|---|---|
| [windows-server.md](windows-server.md) | Windows 内网部署手册：环境、数据库、`.env`、迁移与初始化、前端构建与反向代理、常驻运行、升级、备份恢复、常见问题 |
| [acceptance-checklist.md](acceptance-checklist.md) | 最终验收清单（环境、账号、账套、申请、审批、查询、解析、导入导出、界面） |
| [manual-test-plan.md](manual-test-plan.md) | 线下环境手工验收测试计划（A～L 分组用例） |
| [offline_test.ps1](offline_test.ps1) | 本地/离线环境快速检查脚本 |

## 二、功能与规则说明

| 文档 | 主题 |
|---|---|
| [unified-account-upgrade.md](unified-account-upgrade.md) | 统一账户模型（`accounts`）：迁移 004、规则、接口、页面 |
| [account-active-only-upgrade.md](account-active-only-upgrade.md) | 账号启用/停用与员工在职状态联动、查询筛选、两种导入差异 |
| [password-policy-upgrade.md](password-policy-upgrade.md) | 密码策略（默认 8 位、可选强密）、生效范围、接口 |
| [child-disable-date-rule.md](child-disable-date-rule.md) | 子女停用起始日期、待停用状态、历史发票可用性、年度规则 |
| [date-format-upgrade.md](date-format-upgrade.md) | 日期统一 `YYYY-MM-DD`：后端类型解析器、前端格式化、默认报销日期 |
| [storage-root-files-upgrade.md](storage-root-files-upgrade.md) | 票据文件存储规则：`<主目录>/files/<YYYYMMDD>/<sha256>.<ext>` |
| [master-data-export-upgrade.md](master-data-export-upgrade.md) | 主数据 Excel 导出（「员工账号」「子女」两 Sheet）与再导入 |

## 三、申请页交互

| 文档 | 主题 |
|---|---|
| [apply-lookup-focus-jump.md](apply-lookup-focus-jump.md) | 代他人申请：员工检索、精准定位、焦点跳转至发票粘贴框 |
| [approver-search-default-date.md](approver-search-default-date.md) | 审批角色员工模糊检索接口、申请页默认报销日期规则 |
| [apply-rows-prepend.md](apply-rows-prepend.md) | 连续扫码/上传/粘贴：最新发票始终插入表格第 1 行 |
| [apply-topbar-layout.md](apply-topbar-layout.md) | 申请页合计与操作栏位置 |
| [scanner-auto-parse-upgrade.md](scanner-auto-parse-upgrade.md) | 扫描枪全局捕获自动解析规则 |
| [relation-quota-width-upgrade.md](relation-quota-width-upgrade.md) | 发票姓名关系校验、超额度建议金额、报销类型下拉宽度 |

## 四、审批与记录

| 文档 | 主题 |
|---|---|
| [approval-tree-list.md](approval-tree-list.md) | 审批树状清单（5 层）、各层金额汇总、本层批量处理 |
| [approval-filter-batch-summary.md](approval-filter-batch-summary.md) | 待审批筛选、汇总、批量接口（items/filter 两种模式） |
| [approval-history-upgrade.md](approval-history-upgrade.md) | 审批记录只读接口与管理端页面 |

## 五、归档

| 路径 | 说明 |
|---|---|
| [archive/import-20261230-backup.mjs](archive/import-20261230-backup.mjs) | 一次性历史数据补录脚本（2026-12-30 备份数据，按 `MIG-20261223-A2026` 批次导入），仅作审计留存，不用于日常运维 |

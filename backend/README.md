# 企业医药费报销系统 - 后端工程

Node.js 22 + Express 5 + PostgreSQL。统一账户模型（迁移 `001`～`005`）。

## 运行

1. `npm ci`
2. `copy .env.example .env`
3. 修改 `DATABASE_URL`、`SESSION_SECRET`、`FILE_STORAGE_ROOT` 与默认账号密码（变量含义见 [`../docs/部署安装手册.md`](../docs/部署安装手册.md) 5.2 节）
4. `npm run init`（首次：`npm run migrate && npm run seed`；生产环境后续只执行 `npm run migrate`）
5. `npm start`

其他脚本：`npm run dev`（`node --watch`）、`npm run lint`（`node --check`）、`npm test`（`node --test`，77 项）。

## 已实现

- 登录 / Session（`connect-pg-simple`）/ RBAC（EMPLOYEE、HR、FINANCE、ADMIN）
- 统一账号（员工资料 + 登录账号 + 子女）管理：查询分页、新增、编辑、停用/启用、重置密码、CSV 导入
- 年度账套（2022–2027 预置，支持创建、编辑、删除、启用、关闭）
- 年度额度与可用额度（年度额度 − 已通过 − 待审批）
- 报销分类（3 个）、报销类型与固定比例（12 条）
- 报销申请事务：发票全局查重、职工/子女/退休人员识别、男职工单数年/女职工双数年、发票日期与员工生命周期校验、子女停用日期规则、个人自付 × 报销比例
- 逐票审批 / 批量审批（单次上限 1000、每条明细独立 `SAVEPOINT`）、驳回释放发票
- 审批记录查询（按年度、批次号、审批人、申请单号、员工工号筛选，明细去重后合计）
- 系统参数、操作日志
- 文本解析、票据文件落盘、远程 URL 代理基础网关（含 SSRF 防护）
- 主数据 Excel 导入 / 导出（员工账号、子女，往返同格式）

## 主数据 Excel 导入

从 Excel（.xlsx）导入账号、员工资料与子女，默认只做校验（dry-run），确认后再写库。

```bash
npm run template:master                       # 生成导入模板 master-data-template.xlsx
npm run import:master -- 数据.xlsx --inspect  # 只看文件结构、Sheet 识别与列映射结果
npm run import:master -- 数据.xlsx            # dry-run 校验 + 与库比对（不写库）
npm run import:master -- 数据.xlsx --apply --password=Init1234   # 正式导入
```

- **推荐版式：统一员工账号表**（Sheet「员工账号」+「子女」），一行包含员工资料 + 账号字段，支持全部在职状态与角色；导出文件即此版式，可直接再导入。
- **兼容旧版式**：①「员工 / 子女 / 员工账号」三张表；② 单表扁平花名册（一行一名员工、同一行含子女姓名，自动拆分，如「Master」表）。Sheet 名含对应关键字即自动识别，也可用 `--sheets` 显式指定。
- 幂等键：账号 = 用户名；子女 = 工号 + 子女姓名 + 出生日期。已存在则更新，可重复执行。
- 账号 Sheet 校验：用户名重复、初始密码不符合密码策略（默认 ≥ 8 位）会在 dry-run 阶段报错。旧版式中按“用户名 = 工号”为在职且启用的员工建号，退休/离职/停用员工不建号。
- 表头支持常见中文别名（职工姓名/员工编号/人员编号、部门/科室、入公司日/入职日期…），也可用 `--map=map.json` 覆盖。
- 日期支持 `2026-09-01`、`2026/9/1`、`2026.9.1`、`20260901`、`2026年9月1日` 与 Excel 日期单元格。
- 特殊规则：无“状态”列但部门为“退休”的行按退休人员（RETIRED）导入；入职日期留空时保留库中现值（库中不存在该员工则报错）；“子女报销失效日”有值时子女置为停用并记录失效日。
- 写入前输出与数据库的差异预览（新增/更新/停用/无变化/跳过 + 差异样例），确认后再加 `--apply`。
- 其他参数：`--skip-invalid`（跳过错误行）、`--reset-passwords`（已存在账号也重置为初始密码）。

## 主数据导出

```bash
npm run export:master                              # 导出全部 Sheet 到当前目录
npm run export:master -- D:\master-data.xlsx       # 指定输出路径
npm run export:master -- --only=accounts,children  # 只导出指定 Sheet
npm run export:master -- --enabled-only            # 仅导出启用账号及其子女
```

导出 Sheet「员工账号」（工号、姓名、性别、部门、员工属性、入职日期、离职日期、状态、用户名、角色、初始密码(留空)、启用）与「子女」（工号、子女姓名、性别、出生日期、子女报销失效日、启用），单元格按文本保存，不导出密码或哈希。

## 注意

- 真实 OCR 未接通：`src/config/env.js` 的 zod schema 未声明 `OCR_ENDPOINT`，`parser.service.js` 读取的 `env.OCR_ENDPOINT` 恒为空；`OCR_PROVIDER`、`PARSER_ALLOWED_HOSTS` 无代码读取。PDF/OFD 文本解析与正则兜底可用，需 OCR 的票据请人工录入。
- 系统参数中仅 `children_visible` 被代码读取；`employee_name_visible`、`invoice_url_proxy_enabled`、`ocr_enabled`、`session_timeout_minutes` 仅初始化、未生效。
- 票据文件只落盘，未写入 `file_records`，未与申请单关联。
- `operation_logs` 的 `request_ip`、`user_agent` 当前未写入。
- 以上缺口详见 [`../docs/测试报告.md`](../docs/测试报告.md) 第 8 章。

# 企业医药费报销系统

## 项目状态

工程交付版（统一账户模型，数据库迁移 `001`～`005`）。

## 目录

- `backend`：Node.js 22 + Express 5 + PostgreSQL
- `frontend`：Vue 3.5 + Vite 7 + Arco Design Vue
- `docs`：交付文档（需求说明书、设计说明书、数据库设计、接口文档、部署安装手册、用户操作手册、测试报告），入口见 [`docs/README.md`](docs/README.md)
- `deployment`：部署手册、验收清单、手工测试计划及各功能规则说明，入口见 [`deployment/README.md`](deployment/README.md)
- `test-fixtures`：离线测试样例

## 快速开始

```bash
cd backend
npm ci
copy .env.example .env      # 按实际环境修改 DATABASE_URL、SESSION_SECRET、默认账号密码
npm run init                # migrate + seed（首次初始化）
npm start                   # 默认 http://0.0.0.0:3000

cd ../frontend
npm ci
npm run dev                 # 开发：Vite 代理 /api 到 localhost:3000
npm run build               # 生产：产物在 frontend/dist
```

完整部署步骤见 [`docs/部署安装手册.md`](docs/部署安装手册.md) 与 [`deployment/windows-server.md`](deployment/windows-server.md)。

## 已锁定核心规则

1. 报销年度采用年度账套，默认当前自然年，支持历史年度补登。
2. 创建下一年度账套时复制上一年度参数；历史年度账套可再次编辑，尤其允许调整“是否补登”。
3. 报销比例属于报销类型固定参数，不按年度配置；报销明细保存实际使用比例快照。
4. 年度额度为员工本人 + 合规子女年度总额。
5. 可用额度 = 年度额度 − 已通过金额 − 待审批金额。
6. 报销金额 = 个人自付 × 报销比例（保留到分）。
7. 男职工单数年、女职工双数年决定子女报销年度资格。
8. 退休人员直接识别为退休人员分类；非退休人员按发票姓名识别本人/子女。
9. 发票号码全局唯一；驳回后释放当前占用，历史审批记录保留。
10. 审批修改后的姓名/日期/个人自付必须重新执行业务校验。

## 统一账户模型

迁移 `004_unify_accounts_employee.sql` 将原 `employees` 与 `users` 合并为 `accounts`：**一名人员一条记录**，同时保存员工资料（工号、姓名、性别、部门、员工属性、入离职日期、在职状态）与登录账号（用户名、角色、密码、启用）。子女信息在 `employee_children`，按账号关联。

- 角色：`EMPLOYEE`（员工）/ `HR` / `FINANCE`（财务）/ `ADMIN`（管理员）；HR、财务、管理员可为本人或代他人申请并可审批。
- 所有人员（在职/离职/退休/停用）均保留一条 `accounts` 记录；停用只置 `enabled=false`，不删除。
- 停用账号：`ACTIVE → RESIGNED`（`RETIRED` 不变），并同步停用其启用中的子女（写入 `disabled_date`）；重新启用时员工状态恢复 `ACTIVE`，**子女不自动恢复**。
- 停用后不可登录，已登录会话在下次请求时被清除。
- 管理端「员工账号」页（`/admin/accounts`，旧路径 `/admin/employees`、`/admin/users` 自动跳转）支持按关键字（工号/姓名/用户名/部门）、角色、员工状态、账号状态查询分页，并可在同一弹窗内维护员工资料与子女。
- 规则细节与验证步骤见 [`deployment/unified-account-upgrade.md`](deployment/unified-account-upgrade.md)、[`deployment/account-active-only-upgrade.md`](deployment/account-active-only-upgrade.md)（后者标注了被统一账户模型取代的旧规则）。

## 密码策略（可选项）

默认只校验最小长度：**8 位**，不要求大小写字母或数字组合。可通过后端环境变量调整：

- `PASSWORD_MIN_LENGTH`：最小长度，默认 `8`（1～72）。
- `PASSWORD_REQUIRE_COMPLEXITY`：是否要求强密码，默认 `false`；设为 `true` 时除最小长度外，还必须同时包含大写字母、小写字母和数字。

修改 `.env` 后重启后端生效；账号管理、修改密码、导入以及前端表单提示均读取同一策略（`GET /api/v1/auth/password-policy`）。

## 主数据导入 / 导出（Excel，同格式往返）

导出与导入使用完全一致的 Sheet 名、表头与枚举值，导出的文件可直接再导入（建议先 dry-run 校验）。

| Sheet | 列 |
|---|---|
| 员工账号 | 工号、姓名、性别、部门、员工属性、入职日期、离职日期、状态、用户名、角色、初始密码(留空)、启用 |
| 子女 | 工号、子女姓名、性别、出生日期、子女报销失效日、启用 |

导出入口：

- 管理端「员工账号」页工具栏 **导出主数据(Excel)**；
- 接口 `GET /api/v1/admin/master-data/export`，可选 `?only=accounts,children`、`?enabledOnly=true`；
- 命令行（在 `backend` 目录）：
  - `npm run export:master`（默认输出 `master-data-YYYYMMDD-HHmmss.xlsx` 到当前目录）
  - `npm run export:master -- D:\master-data.xlsx --only=accounts`
  - `npm run export:master -- --enabled-only`（仅启用员工、其子女）

导入入口（`backend` 目录）：

```bash
npm run template:master                         # 生成导入模板 master-data-template.xlsx
npm run import:master -- 数据.xlsx --inspect     # 只看文件结构、Sheet 识别与列映射
npm run import:master -- 数据.xlsx               # dry-run 校验 + 与库比对（不写库）
npm run import:master -- 数据.xlsx --apply --password=Init1234
```

说明：

- 所有单元格按文本保存，日期为 `YYYY-MM-DD` 文本，工号前导 0 不会丢失；
- 账号 Sheet 不导出密码哈希（初始密码列留空），再次导入时已有账号不改密码（除非 `--reset-passwords`），新建账号使用 `--password` 传入的初始密码；
- 幂等键：账号 = 用户名；子女 = 工号 + 子女姓名 + 出生日期；导入前会输出与数据库的差异预览（新增/更新/停用/无变化/跳过）；
- 旧版「员工 / 子女 / 员工账号」三列表格式与单表扁平花名册仍可被导入器识别，见 [`backend/README.md`](backend/README.md)。

## 当前交付边界

已实现前后端工程、数据库迁移、业务事务、管理后台 API、前端页面与自动化测试。

以下能力为**已知缺口**（详见 [`docs/系统需求说明书.md`](docs/系统需求说明书.md) 第 7 章与 [`docs/测试报告.md`](docs/测试报告.md) 第 8 章）：

- 真实 OCR 未接通：`config/env.js` 未声明 `OCR_ENDPOINT`，`OCR_PROVIDER`、`PARSER_ALLOWED_HOSTS` 无代码读取，需 OCR 的票据须人工录入；
- 系统参数中仅 `children_visible` 被代码读取；
- 票据文件只落盘，未写入 `file_records`，页面未提供附件下载入口；
- `operation_logs` 的 `request_ip`、`user_agent` 当前未写入。

## 测试

```bash
cd backend  && npm test    # node --test，77 项
cd frontend && npm test    # node --test，52 项
```

测试结果与覆盖范围见 [`docs/测试报告.md`](docs/测试报告.md)。

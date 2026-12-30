# Windows 内网部署手册（基于最新代码）

> 适用版本：本仓库最新代码（统一账户模型，迁移 001～005）。
> 本文替代旧版部署说明：`npm run init` 现在会同时写入 2022–2027 年度账套、3 个报销分类、12 个报销类型、5 个系统参数，以及 `admin` / `finance01` 两个默认管理账号。

## 1. 环境要求

| 项目 | 要求 |
|---|---|
| 操作系统 | Windows Server 2019/2022 或 Windows 10/11（64 位） |
| Node.js | 22.x（`backend/package.json` 的 `engines` 要求 `>=22 <27`） |
| PostgreSQL | 14+（建议 16），数据库编码 UTF8 |
| npm | 随 Node 提供（建议 10+） |
| 浏览器 | Edge / Chrome 最新版（发票二维码图片识别依赖 `BarcodeDetector`，需 Chromium 内核） |
| 网络 | 内网固定 IP；服务器可访问 npm 镜像源；离线环境可整目录拷贝 `node_modules` 或使用内网 npm 缓存 |

## 2. 目录规划

建议部署在 `D:\MedicalReimbursement`，目录结构：

```
MedicalReimbursement\
├─ backend\          后端（Node.js + Express + PostgreSQL）
│  ├─ .env           运行时配置（由 .env.example 复制，不纳入 Git）
│  ├─ migrations\    数据库迁移 SQL（001～005）
│  └─ scripts\       迁移、初始化、主数据导入导出脚本
├─ frontend\         前端（Vue3 + Vite + Arco Design Vue）
│  └─ dist\          构建产物（npm run build 生成，不纳入 Git）
├─ deployment\       部署与验收文档
└─ files\            票据文件存储目录（运行时自动生成，不纳入 Git）
```

`files` 是默认票据存储根目录（`<项目主目录>/files/<YYYYMMDD>/<sha256>.<ext>`），请确保运行 Node 的 Windows 账户对该目录有读写权限。

## 3. 数据库准备

使用 PostgreSQL 超级用户或具备建库权限的账号执行：

```sql
CREATE ROLE reimbursement LOGIN PASSWORD '请替换为强密码';
CREATE DATABASE medical_reimbursement OWNER reimbursement ENCODING 'UTF8';
```

连接串示例：

```
DATABASE_URL=postgresql://reimbursement:<密码>@127.0.0.1:5432/medical_reimbursement
```

如 PostgreSQL 开启 SSL，设置 `PGSSL=true`。

## 4. 后端部署

在 `backend` 目录执行：

```bat
npm ci
copy .env.example .env
```

按实际环境修改 `.env`（至少修改 `DATABASE_URL`、`SESSION_SECRET`、数据库密码与默认账号密码）：

| 变量 | 默认值（.env.example） | 说明 |
|---|---|---|
| `NODE_ENV` | `development` | `development` / `test` / `production` |
| `PORT` | `3000` | 后端监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `TRUST_PROXY` | `0` | 反向代理层数（放在 Nginx/IIS 后按需设置） |
| `DATABASE_URL` | — | PostgreSQL 连接串（必填） |
| `PGSSL` | `false` | 是否启用数据库 SSL |
| `PGPOOL_MAX` | `10` | 连接池上限（1～100） |
| `SESSION_SECRET` | 示例值 | 必须改为随机长串，长度 ≥ 32 |
| `SESSION_NAME` | `medical_reimbursement.sid` | Session Cookie 名 |
| `SESSION_MAX_AGE_MS` | `7200000` | 会话有效期（毫秒，默认 120 分钟） |
| `SESSION_SECURE` | `false` | HTTPS 部署时设为 `true` |
| `SESSION_SAME_SITE` | `lax` | `lax` / `strict` / `none` |
| `FILE_STORAGE_ROOT` | `files` | 票据存储根目录；相对路径按项目主目录解析，也可填绝对路径 |
| `MAX_UPLOAD_MB` | `20` | 单文件上传/远程下载大小上限（MB，最大 200） |
| `DEFAULT_ADMIN_USERNAME` / `DEFAULT_ADMIN_PASSWORD` | `admin` / `admin123` | 初始化管理员账号（密码 ≥ 8 位） |
| `DEFAULT_FINANCE_USERNAME` / `DEFAULT_FINANCE_PASSWORD` | `finance01` / `finance123` | 初始化财务账号（密码 ≥ 8 位） |
| `DEFAULT_EMPLOYEE_PASSWORD` | `12345678` | CSV 导入/历史员工补建账号的默认初始密码（密码 ≥ 8 位） |
| `PASSWORD_MIN_LENGTH` | `8` | 密码最小长度（1～72） |
| `PASSWORD_REQUIRE_COMPLEXITY` | `false` | 是否要求大写+小写+数字组合 |

然后初始化数据库并启动：

```bat
npm run init
npm start
```

`npm run init` 等价于 `npm run migrate && npm run seed`：

- `migrate`：按序执行 `migrations/001_init.sql` ～ `005_approval_history_columns.sql`，已执行的版本记录在 `schema_migrations` 表，重复执行自动跳过。
- `seed`：幂等写入默认数据：
  - 默认账号 `admin`（ADMIN）、`finance01`（FINANCE），`must_change_password = true`；
  - 年度账套 2022–2027：额度统一 10000 元，2026 为默认 `ACTIVE` 账套，2027 为 `DRAFT` 预置账套（补登允许，男职工单数年/女职工双数年子女规则）；
  - 报销分类 3 个：职工医药费、子女医药费、退休人员医药费；
  - 报销类型 12 条及固定比例（详见 `backend/src/config/init-defaults.js`）；
  - 系统参数 5 条：`employee_name_visible`、`children_visible`、`invoice_url_proxy_enabled`、`ocr_enabled`、`session_timeout_minutes`。

> 注意：`seed` 对年度账套、分类、类型使用 `ON CONFLICT ... DO UPDATE`，重复执行会把这几类基础数据恢复为默认值；生产环境日常运维只需执行 `npm run migrate`，不要随意重复执行 `seed`。

健康检查：

```
GET http://127.0.0.1:3000/api/v1/health
```

返回 `{"success":true,...,"data":{"service":"enterprise-medical-reimbursement","status":"UP","dbTime":...}}` 表示后端与数据库连接正常。

## 5. 前端部署

在 `frontend` 目录执行：

```bat
npm ci
npm run build
```

构建产物位于 `frontend/dist`。前端请求统一走 `/api/v1`（`axios baseURL`），`npm run dev` 时由 Vite 代理到 `http://localhost:3000`。

生产环境用 IIS 或 Nginx 托管 `dist`，并把 `/api` 反向代理到后端：

```nginx
server {
    listen 80;
    server_name medical.example.local;
    root D:/MedicalReimbursement/frontend/dist;
    index index.html;

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        try_files $uri $uri/ /index.html;   # 前端为 history 路由，需回退到 index.html
    }
}
```

若使用 IIS，需要安装 URL Rewrite 并配置反向代理，同时为 SPA 路由配置回退规则（参考上方的 `try_files`）。

## 6. 后台常驻运行

任选其一：

- PM2：
  ```bat
  npm install -g pm2
  pm2 start src/server.js --name medical98 --cwd D:\MedicalReimbursement\backend
  pm2 save
  ```
- NSSM 注册为 Windows 服务（适合无交互的 Windows Server）。

建议设置开机自启，并配置日志轮转。

## 7. 首次上线检查

- [ ] 修改 `.env` 中的 `SESSION_SECRET`、数据库密码、默认账号密码
- [ ] `admin`、`finance01` 首次登录后立即修改密码（`must_change_password=true` 会强制跳转改密页）
- [ ] 确认 `files` 目录可写，且不在 Web 静态目录下
- [ ] 关闭不必要的外部访问，仅开放 80/443（或内网端口）
- [ ] 制定 PostgreSQL 与 `files` 目录的定期备份策略
- [ ] 执行 `deployment/acceptance-checklist.md` 与 `deployment/manual-test-plan.md`

## 8. 升级步骤（已有环境）

```bat
:: 1) 更新代码（git pull 或替换发布包）
cd backend
npm ci
npm run migrate
npm test
npm start
cd ..\frontend
npm ci
npm run build
```

> 说明：`004_unify_accounts_employee.sql` 会把原 `employees`/`users` 合并为 `accounts`，并清空在线 `session` 表（升级后所有用户需重新登录）。升级前请先备份数据库。

## 9. 备份与恢复

- 数据库备份：`pg_dump -U reimbursement -Fc medical_reimbursement > medical_reimbursement.dump`
- 数据库恢复：`pg_restore -U reimbursement -d medical_reimbursement medical_reimbursement.dump`
- 票据文件：直接备份 `FILE_STORAGE_ROOT` 指向的目录（默认 `<项目主目录>/files`）
- 建议数据库与票据目录在同一时间点成对备份，避免数据库存在 `file_records.relative_path` 但磁盘缺少文件。

## 10. 常见问题

| 现象 | 原因与处理 |
|---|---|
| 启动报 `ZodError` / 配置校验失败 | `.env` 缺少 `DATABASE_URL`，或 `SESSION_SECRET` 不足 32 位，或 `DEFAULT_*_PASSWORD` 不足 8 位 |
| 登录后接口返回 401 | Session 未携带（检查前端是否同源、Cookie 的 `secure`/`sameSite` 配置）；或账号被停用后会话已被清除 |
| 上传/下载票据失败 | 检查 `FILE_STORAGE_ROOT` 权限；远程下载默认禁止内网地址（SSRF 防护），超时 10 秒 |
| 图片 OCR 不生效 | 当前版本未接入真实 OCR：`env.js` 未声明 `OCR_ENDPOINT`，`OCR_PROVIDER`/`PARSER_ALLOWED_HOSTS` 也未被读取；图片上传会返回“未能提取文字，请配置 OCR 服务或手工录入”，请人工录入 |
| `npm run init` 后数据被重置 | `seed` 会覆盖年度账套/分类/类型默认值，生产环境只执行 `npm run migrate` |

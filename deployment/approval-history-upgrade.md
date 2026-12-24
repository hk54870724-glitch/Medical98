# 方案1：审批记录只读页面 —— 已部署环境更新说明

> ⚠️ **v2 修正（2026-12-24）**：上一版更新包基于旧源码副本生成，覆盖后会导致服务器上原有的
> `lookupEmployee`（工号查员工/代他人申请）、`canSubmitForOthers`、`getQuota(yearId, employeeId)`
> 及 `/reimbursements/employees/lookup` 路由丢失，表现为 `npm run build` 报
> `"lookupEmployee" is not exported by "src/api/reimbursement.js"`。
> **本版（v2）已基于上游最新 `master`（commit `b5de2ee8`）重新生成并验证**，7 个文件均保留原有全部功能，
> 只在其上叠加审批记录改动。请使用 `Medical98_方案1_审批记录_更新包_v2.zip`，不要再使用旧包。
>
> 若服务器已被旧包覆盖：直接用 v2 包内 7 个文件按相对路径覆盖回去即可（前端 4 个 + 后端 3 个），
> 然后重新执行前端构建或使用 v2 包里的 `frontend/dist/`；本次无数据库变更。

> 适用项目：Medical98 企业医药费报销系统（Node.js + Express + PostgreSQL / Vue3 + Vite）
> 本次改动：新增只读接口 `GET /api/v1/reimbursements/approvals/history` + 管理端「审批记录」页面
> 数据库：**无需任何 DDL / 数据变更**，迁移脚本无需重跑

## 一、本次改动文件清单（7 个）

| # | 相对路径 | 类型 | 说明 |
|---|---|---|---|
| 1 | `backend/src/services/reimbursement.service.js` | 修改 | 新增 `approvalHistory()`：按年度/批次/审批人/申请单号/员工工号/动作筛选 + 分页 + 汇总（只读） |
| 2 | `backend/src/controllers/reimbursement.controller.js` | 修改 | 新增 `approvalHistory` 控制器 |
| 3 | `backend/src/routes/reimbursement.routes.js` | 修改 | 注册 `GET /approvals/history`（`HR` / `FINANCE` / `ADMIN`，`/:id` 路由之前） |
| 4 | `frontend/src/api/reimbursement.js` | 修改 | 新增 `getApprovalHistory(params)` |
| 5 | `frontend/src/layouts/MainLayout.vue` | 修改 | 管理员菜单新增「审批记录」 |
| 6 | `frontend/src/router/index.js` | 修改 | 新增路由 `/admin/approval-history`（仅 `ADMIN`） |
| 7 | `frontend/src/views/ApprovalHistoryView.vue` | **新增** | 只读页面：筛选、4 项汇总、表格、分页 |

接口行为（只读、不改业务数据、不写操作日志）：

- 参数：`yearId`、`importBatchNo`、`operatorUserId`、`operatorUsername`、`action`、`applicationNo`、`employeeNo`、`page`、`pageSize`（≤500）
- 返回：`{ items, page, pageSize, total, totalPages, summary: { approvals, applications, details, reimbAmount } }`
- 权限：未登录 401；`EMPLOYEE` 403；`ADMIN/HR/FINANCE` 200
- 页面默认筛选：2026 年账套 + 批次 `MIG-20261223-A2026` + 审批人 `mig_approver`，打开即可看到迁移的 1,082 条审批记录（323 张申请单、217,268.21 元）；清空筛选可查看全部审批记录

---

## 二、更新前准备

1. **备份（必须）**
   - 部署目录整目录备份：`<部署目录>` → `<部署目录>_bak_YYYYMMDD`
   - 若前端为独立静态站点：备份站点目录（如 `D:\MedicalReimbursement\frontend\dist` 或 IIS/Nginx 的站点根目录）
   - 数据库本次无变更，可按常规做一次逻辑备份即可
2. **窗口**：建议在业务低峰操作；后端重启通常数秒，期间登录/提交会短暂失败
3. **源码位置**：本次修改已在源码目录 `C:\Users\1001013\WorkBuddy\2026-12-22-14-16-12\medical98\Medical98-master` 完成并验证；更新包 zip 内含上述 7 个文件（按相同相对路径），可直接覆盖到部署源码目录

```powershell
# Windows PowerShell 备份示例（路径按实际替换）
$ts = Get-Date -Format yyyyMMdd_HHmm
Copy-Item -Recurse "D:\MedicalReimbursement" "D:\MedicalReimbursement_bak_$ts"
```

```bash
# Linux 备份示例
ts=$(date +%Y%m%d_%H%M); cp -a /opt/medical98 /opt/medical98_bak_$ts
```

---

## 三、更新后端（必做）

### 3.1 覆盖源码

把更新包内的 `backend/src/...` 3 个文件按相对路径覆盖到部署目录（或你实际运行后端的源码目录）。

### 3.2 安装依赖（本次依赖无变化）

- 若部署目录已有 `backend/node_modules`，可跳过 `npm ci`，直接重启
- 若是新机器/无依赖：在 `backend` 目录执行 `npm ci`

### 3.3 语法自检（可选）

```powershell
cd <部署目录>\backend
node --check src/services/reimbursement.service.js
node --check src/controllers/reimbursement.controller.js
node --check src/routes/reimbursement.routes.js
```

### 3.4 重启后端（按实际托管方式选一种）

| 部署方式 | 操作 |
|---|---|
| NSSM / Windows 服务 | `nssm restart <服务名>`（或 `Restart-Service <服务名>`） |
| PM2 | `pm2 restart <进程名>` |
| 计划任务 / 手工 `npm start` | 结束旧 `node` 进程后，在 `backend` 目录执行 `npm start`（建议改由 NSSM/PM2 托管，避免关终端即停） |
| Docker | 将 3 个文件同步进镜像构建上下文，执行 `docker compose up -d --build`（或挂载了 `backend/src` 卷则重启容器即可） |

### 3.5 后端自检

```bash
curl http://127.0.0.1:3000/api/v1/health
# 未登录访问新接口应返回 401
curl -i http://127.0.0.1:3000/api/v1/reimbursements/approvals/history
```

---

## 四、更新前端（两种方式任选其一）

> 前端是 Vite 构建后的纯静态文件（`frontend/dist`），API 通过现有 `/api` 反向代理访问，**无需修改任何 Nginx / IIS 配置**。

### 方式 A（推荐）：在构建机/部署机重新构建

```powershell
cd <源码目录>\frontend
npm ci
npm run build
# 构建成功标志：末尾出现 "✓ built in ..."，且 dist\assets 下生成 ApprovalHistoryView-*.js / .css
```

然后把 `frontend\dist\` 下的**全部内容**同步到实际静态站点目录：

1. 备份旧站点目录（见第二节）
2. 清空旧站点目录中的旧文件（尤其 `assets/` 下旧 hash 文件），避免残留
3. 将新 `dist\*` 全部复制过去（保持 `index.html` 与 `assets/` 同级）
4. 静态站点无需重启；若是 IIS/Nginx，建议确认首页可访问并让用户 `Ctrl+F5` 强制刷新

### 方式 B（免构建）：直接使用本次已构建好的 `frontend/dist`

更新包的 `frontend/dist/` 即本次已验证的构建产物（与修改后源码一致），可直接替换静态站点目录内容，步骤同上第 1~4 步。

> 注意：更新包里的 `dist` 使用相对/默认 `baseURL=/api/v1`，与现有反向代理一致；如果你们的部署改过 `vite.config.js` 的 `base` 或反向代理前缀，请改用方式 A 重新构建。

### 常见前端托管位置

| 托管方式 | 要替换的目录 |
|---|---|
| Nginx | `root` 指向的目录（如 `/usr/share/nginx/html` 或 `/opt/medical98/frontend/dist`） |
| IIS | 站点「基本设置 → 物理路径」（如 `D:\MedicalReimbursement\frontend\dist`） |
| Node/Express 独立托管 | 实际托管静态文件的 `dist` 目录（本项目 `backend` 默认不托管 dist，需看现场反代/静态服务配置） |
| Docker + Nginx 镜像 | 构建上下文中的 `frontend/dist`，`docker compose up -d --build` 重建前端镜像；或挂载卷直接替换宿主目录后重载 Nginx |

---

## 五、更新后验证清单

1. **登录**：使用 `ADMIN` 角色账号（如 `admin`，或你已启用的 `mig_approver`）登录
2. **菜单**：顶部菜单出现「审批记录」（位于「年度账套」之后），点击进入 `/admin/approval-history`
3. **默认视图**：筛选默认 `2026 年` + 批次 `MIG-20261223-A2026` + 审批人 `mig_approver`，应显示：
   - 审批记录：**1,082**
   - 涉及申请单：**323**
   - 涉及明细：**1,082**
   - 报销金额合计：**217,268.21**
   - 表格每页 20 条，共 55 页
4. **筛选验证**：
   - 申请单号输入 `BX2026MIG0001` → 4 条，金额合计 532.00
   - 员工工号输入 `5093976` → 28 条 / 6 张申请单 / 2,544.95 元
   - 审批人改为不存在值 `no_such` → 0 条，汇总全部为 0
   - 清空审批人与批次、年度保留 2026 → 仍为 1,082 条（当前库仅迁移数据有审批记录）
5. **权限验证**：
   - 未登录直接访问接口 → 401
   - `EMPLOYEE` 角色账号访问接口或直接输入 `/admin/approval-history` → 403 / 被路由拦回
6. **回归**：原有「待审批」「我的申请」「年度账套」等页面功能不受影响
7. 如页面仍是旧版（无菜单/404），优先检查：`index.html` 是否已替换、浏览器是否缓存、静态目录是否指向新 `dist`

---

## 六、回滚方法

本次不涉及数据库变更，回滚只需恢复代码/静态文件：

1. **后端**：用备份的 3 个文件覆盖回 `backend/src/...`，重启后端服务
2. **前端**：删除当前站点目录内容，将备份的旧 `dist`（或整个站点目录备份）复制回来；浏览器 `Ctrl+F5`
3. 验证旧版首页、登录、待审批等页面正常

---

## 七、备注与排错

- 页面时间列按浏览器本地时区显示（服务器/客户端为 Asia/Shanghai 时即北京时间）；日期列由后端 `to_char` 输出 `YYYY-MM-DD`，无时区偏移
- 接口只读，不写 `operation_logs`，也不会改变申请单/明细/审批/额度
- 页面仅 `ADMIN` 可见；接口允许 `HR/FINANCE/ADMIN` 调用（与「待审批」接口权限一致），便于后续财务查历史
- 若重启后接口 404：确认覆盖的是实际运行的 `backend/src`（不是另一份拷贝），且进程已真正重启（看启动日志/健康检查）
- 若前端构建报 Node 版本错误：项目要求 Node 22（`backend/package.json` engines `>=22 <27`），本次验证使用 Node 22.23.4
- 若部署在 Docker：替换源码后需重新 build 镜像或确认挂载卷生效；只重启容器不会自动加载镜像内旧代码

---

*本次修改已在源码目录完成并通过验证：前端 `npm run build` 成功、前端测试 9/9、后端测试 24/24；临时 PostgreSQL 17 + 迁移数据实测接口默认返回 total=1082 / summary(1082,323,1082,217268.21)，分页、筛选、401/403/422 均符合预期。*

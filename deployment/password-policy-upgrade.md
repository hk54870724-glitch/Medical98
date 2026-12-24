# 密码策略可配置（默认 8 位非强密）—— 已部署环境更新说明

> 适用项目：Medical98 企业医药费报销系统（Node.js + Express + PostgreSQL / Vue3 + Vite）
> 本次改动：密码强度改为可选项，默认只校验最小长度 8 位（不要求大小写/数字组合）；统一账号管理、重置密码、首次改密、主数据/账号批量导入的前后端校验。
> 数据库：**无需任何 DDL / 数据变更**。

## 一、配置项（后端 `.env`）

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `PASSWORD_MIN_LENGTH` | `8` | 密码最小长度（1~72） |
| `PASSWORD_REQUIRE_COMPLEXITY` | `false` | `false`：仅校验最小长度（非强密，默认）；`true`：额外要求同时包含大写字母、小写字母和数字 |

修改 `.env` 后重启后端即可生效，无需重新构建前端。
前端通过公开接口 `GET /api/v1/auth/password-policy` 动态读取当前策略并显示对应提示、做同等校验。

## 二、本次改动文件

| 相对路径 | 说明 |
|---|---|
| `backend/src/config/env.js` | 新增 `PASSWORD_MIN_LENGTH`、`PASSWORD_REQUIRE_COMPLEXITY` |
| `backend/src/utils/password.js` | 新增 `getPasswordPolicy()`、`describePasswordPolicy()`、`validatePasswordPolicy()` |
| `backend/src/controllers/auth.controller.js` | 新增 `passwordPolicy()`；首次改密使用统一策略校验 |
| `backend/src/routes/auth.routes.js` | 新增公开路由 `GET /api/v1/auth/password-policy` |
| `backend/src/services/admin.service.js` | 新建账号、重置密码使用统一策略校验 |
| `backend/src/services/master-data-import.service.js` | `assertPasswordPolicy` 改为统一策略校验 |
| `frontend/src/api/auth.js` | 新增 `getPasswordPolicy()` |
| `frontend/src/views/AdminUsersView.vue` | 新建/重置密码按当前策略动态提示与校验 |
| `frontend/src/views/ChangePasswordView.vue` | 首次改密页按当前策略动态提示与校验 |
| `backend/.env.example` | 增加两个密码策略变量示例 |
| `backend/tests/master-data-import.test.js` | 测试覆盖默认非强密与可选强密 |

## 三、已部署环境更新步骤

1. 备份 `C:\Apps\Medical` 与当前静态站点目录。
2. 将以上源码文件按相对路径覆盖到 `C:\Apps\Medical`（前端 3 个、后端 6 个、测试 1 个、`.env.example` 1 个）。
3. 后端：无需安装新依赖，执行语法检查后重启服务：

```powershell
cd C:\Apps\Medical\backend
node --check src/utils/password.js
node --check src/config/env.js
node --check src/controllers/auth.controller.js
node --check src/routes/auth.routes.js
node --check src/services/admin.service.js
node --check src/services/master-data-import.service.js
# 按现有方式重启：nssm restart <服务名> / pm2 restart <名> / 重启 Windows 服务
```

4. 前端：二选一
   - 重新构建：`cd C:\Apps\Medical\frontend && npm run build`，替换静态站点目录；
   - 或直接使用更新包 `Medical98_方案1_审批记录_更新包_v3.zip` 内已构建好的 `frontend/dist/` 替换静态站点目录。
5. 验证：
   - `GET http://127.0.0.1:3000/api/v1/auth/password-policy` 返回 `{"minLength":8,"requireComplexity":false}`；
   - 管理端新建账号/重置密码输入 8 位非强密（如 `psns2027`）可成功；
   - 如需开启强密：`.env` 增加 `PASSWORD_REQUIRE_COMPLEXITY=true` 并重启后端，页面提示自动变为“至少 8 位且包含大写、小写、数字”。

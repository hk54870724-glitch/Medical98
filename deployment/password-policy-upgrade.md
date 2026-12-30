# 密码策略（可配置，默认 8 位非强密）—— 现状说明

> 本文由最新代码重新生成。密码强度为可选项：默认只校验最小长度 8 位，不要求大小写字母或数字组合；可通过后端环境变量开启强密码。

## 一、配置项（`backend/.env`）

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `PASSWORD_MIN_LENGTH` | `8` | 密码最小长度，范围 1～72 |
| `PASSWORD_REQUIRE_COMPLEXITY` | `false` | `false`：仅校验最小长度；`true`：额外要求同时包含大写字母、小写字母和数字 |

修改 `.env` 后重启后端生效。

## 二、校验规则（`src/utils/password.js`）

- 长度按字符数计算，须 ≥ `PASSWORD_MIN_LENGTH`（不足返回 `PASSWORD_TOO_SHORT`）。
- 按 UTF-8 字节数计算不得超过 72 字节（bcrypt 限制，超出返回 `PASSWORD_TOO_LONG`）。
- 开启复杂度时，必须同时包含 `[A-Z]`、`[a-z]`、`\d`（不满足返回 `PASSWORD_COMPLEXITY`）。
- 密码哈希使用 `bcryptjs`，cost = 12（纯 JS 实现，不依赖原生编译，便于 Windows 内网部署）。

## 三、生效范围

| 场景 | 位置 |
|---|---|
| 管理端新增账号（初始密码） | `admin.service.createAccount` → `normalizeAccountFields` |
| 管理端重置账号密码 | `admin.service.resetAccountPassword` |
| 用户修改密码 | `auth.controller.changePassword` |
| 主数据 Excel 导入：行内“初始密码”与命令行 `--password` | `master-data-import.service` / `scripts/import-master-data.js` |
| CSV 导入：`DEFAULT_EMPLOYEE_PASSWORD` | `admin.service.importEmployeesFromCsv` |
| 启动配置校验：`DEFAULT_ADMIN_PASSWORD`、`DEFAULT_FINANCE_PASSWORD`、`DEFAULT_EMPLOYEE_PASSWORD` 至少 8 位 | `src/config/env.js` |

## 四、接口与前端提示

- `GET /api/v1/auth/password-policy` 返回当前策略：`{ "minLength": 8, "requireComplexity": false }`（无需登录）。
- 改密页（`frontend/src/views/ChangePasswordView.vue`）与账号管理弹窗读取该接口，按策略显示提示并做前端预校验；最终以服务端校验为准。
- 首次登录或管理员重置密码后 `must_change_password = true`，用户登录后会被强制跳转到 `/change-password`。

## 五、验证步骤

1. 默认配置下：设置 8 位纯数字密码成功；7 位密码失败并提示“至少 8 位”。
2. 将 `PASSWORD_REQUIRE_COMPLEXITY=true` 并重启：`abcdefgh` 失败并提示需同时包含大写、小写和数字；`Abcdefg1` 成功。
3. 将 `PASSWORD_MIN_LENGTH=10` 并重启：`Abcdefg1`（8 位）失败；`Abcdefgh12` 成功。
4. 前端改密页提示文案随策略变化。

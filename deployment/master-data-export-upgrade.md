# 主数据 Excel 导出升级说明

本次新增「按导入格式导出主数据（员工 / 子女 / 员工账号）」能力，便于备份、核对、批量修改后再导入。

## 变更内容

- 后端新增 `backend/src/services/master-data-export.service.js`、`backend/scripts/export-master-data.js`。
- 管理员接口：`GET /api/v1/admin/master-data/export`（ADMIN 角色），支持 `only=employees,children,users`、`enabledOnly=true`。
- 前端「员工管理」页新增 **导出主数据(Excel)** 按钮（`frontend/src/views/AdminEmployeesView.vue`、`frontend/src/api/admin.js`）。
- `backend/package.json` 新增脚本 `export:master`，`lint` 增加新脚本语法检查。
- 修复导入模板（`npm run template:master`）子女 Sheet 漏列问题：补齐「子女报销失效日」列（位于出生日期与启用之间），
  模板与导出格式的 Sheet 名、列名、顺序完全一致；`填写说明` 同步补充该列用法。
- 无数据库 DDL 变更、无新增 npm 依赖（沿用已有 `exceljs`）。

## 服务器更新步骤（C:\Apps\Medical）

1. 用更新包覆盖 `backend` 与 `frontend/src` 中对应文件（或整体覆盖源码）。
2. 前端：`cd C:\Apps\Medical\frontend && npm run build`（或直接用包内 `frontend/dist` 替换静态站点目录）。
3. 后端：`cd C:\Apps\Medical\backend && node --check scripts/export-master-data.js` 后重启 Node 服务（后端无 build 步骤，无需 `npm ci`）。
4. 刷新页面，管理员进入「员工管理」，点击「导出主数据(Excel)」即可下载。

## 命令行用法

```bat
cd C:\Apps\Medical\backend
npm run export:master
npm run export:master -- D:\master-data.xlsx --only=employees,children
npm run export:master -- D:\master-data.xlsx --enabled-only
```

## 自检与再导入

导出文件与 `npm run import:master` 格式一致，可先做只读检查与 dry-run 预览：

```bat
npm run import:master -- D:\master-data.xlsx --inspect
npm run import:master -- D:\master-data.xlsx
```

- 账号 Sheet 初始密码列始终为空，不导出密码哈希；再次导入已有账号不改密码，新建账号使用 `--password`。
- 子女 Sheet 中填写了「子女报销失效日」即视为停用，因此只有“启用且无失效日”才导出为“是”。
- 员工属性、账号与员工绑定关系不在 Excel 格式中，不会被导出或改动。

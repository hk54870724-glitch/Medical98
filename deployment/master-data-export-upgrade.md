# 主数据 Excel 导出 —— 现状说明

> 本文由最新代码重新生成。当前统一账户模型下，导出与导入同格式：**「员工账号」与「子女」两个 Sheet**（旧版“员工 / 子女 / 员工账号”三 Sheet 导出已随统一账户模型合并）。

## 一、能力与入口

三种入口，导出内容一致：

1. 管理端「员工账号」页工具栏 **导出主数据(Excel)**（仅 ADMIN 可见）；
2. 管理员接口 `GET /api/v1/admin/master-data/export`：
   - `?only=accounts,children`（可选，缺省导出全部；含非法值返回 422 `INVALID_EXPORT_SHEETS`）；
   - `?enabledOnly=true`（仅导出启用账号及其子女）；
3. 命令行（在 `backend` 目录）：
   - `npm run export:master`（默认输出 `master-data-YYYYMMDD-HHmmss.xlsx` 到当前目录）
   - `npm run export:master -- D:\master-data.xlsx --only=accounts,children`
   - `npm run export:master -- --enabled-only`

## 二、Sheet 与列（与导入完全一致）

| Sheet | 列 |
|---|---|
| 员工账号 | 工号、姓名、性别、部门、员工属性、入职日期、离职日期、状态、用户名、角色、初始密码、启用 |
| 子女 | 工号、子女姓名、性别、出生日期、子女报销失效日、启用 |

- 所有单元格按文本格式保存；日期统一 `YYYY-MM-DD` 文本；工号前导 0 不丢失。
- 性别导出 男/女，状态导出 在职/离职/退休，员工属性导出 管理/直接员工/间接员工，启用导出 是/否。
- 「员工账号」Sheet 的“初始密码”列恒为空，绝不导出密码哈希。
- 「子女」Sheet：填写了“子女报销失效日”即视为停用，因此只有“启用且无失效日”才导出为“是”。
- 账号记录一律可导出（含退休/离职/停用）；`enabledOnly=true` 时仅导出启用账号及其子女。
- 未导出字段：密码哈希、账号与员工绑定关系（统一模型下已无独立绑定关系）。

## 三、与导入的配合

导出前会先用导入解析器自检，文件可直接再导入：

```bat
npm run import:master -- D:\master-data.xlsx --inspect
npm run import:master -- D:\master-data.xlsx            :: dry-run 校验 + 差异预览
npm run import:master -- D:\master-data.xlsx --apply --password=初始密码
```

- 再次导入时已有账号不改密码（除非 `--reset-passwords`）；新建账号使用 `--password` 或行内“初始密码”。
- 导入规则详见 `backend/README.md` 与 `deployment/manual-test-plan.md`。

## 四、代码位置与测试

- 后端：`src/services/master-data-export.service.js`（`MASTER_SHEETS`、`mapAccountRow`、`mapChildRow`、`fetchMasterData`、`buildMasterDataWorkbook`、`exportMasterData`）、`src/controllers/admin.controller.js`（`exportMasterData`）、`scripts/export-master-data.js`
- 前端：`frontend/src/api/admin.js`（`exportMasterData`）、`frontend/src/views/AdminAccountsView.vue`
- 测试：`backend/tests/master-data-export.test.js`、`backend/tests/master-data-import.test.js`
- 无数据库 DDL 变更、无新增依赖（使用已有 `exceljs`）。

## 五、验证

1. 管理端导出下载文件包含「员工账号」「子女」两个 Sheet，列顺序与上表一致。
2. 用 `npm run import:master -- 文件.xlsx --inspect` 能识别两个 Sheet 与全部列；dry-run 无错误。
3. 导出文件再次 `--apply` 导入后，第二次 dry-run 显示全部“无变化”。
4. `?only=accounts` 只包含「员工账号」Sheet；`?only=foo` 返回 422。
5. 导出文件中“初始密码”列为空。

# 票据文件存储目录修正为「主目录/files」上线说明

## 现象与根因

扫描枪扫描二维码发票时，后端会把下载到的票据文件保存到磁盘。原逻辑：

```js
const day = new Date().toISOString().slice(0,10).replaceAll('-','');   // UTC 日期
const full = path.resolve(env.FILE_STORAGE_ROOT, day, `${hash}.${ext}`);
```

当 `backend/.env` 的 `FILE_STORAGE_ROOT` 配成 `.` / 项目主目录（或未配置好）时，日期目录
（如 `20261225`）就生成在项目主目录/启动目录下；且日期取 UTC，东八区 0~8 点还会归到前一天。

## 修改内容（仅后端）

- 新增 `backend/src/utils/storage.js`，统一解析存储根目录：
  - 未配置 / 空 / `.` / `./` / 绝对路径恰好等于项目主目录 → **`<项目主目录>/files`**；
  - 相对路径（如 `files`、`data/invoices`）→ 相对**项目主目录**解析，不再受 Node 启动时的 cwd 影响；
  - 其他绝对路径（如 `D:/MedicalReimbursement`）→ 原样使用；
  - 路径拼接带越界（`..`）校验。
- 文件日期子目录改用服务器**本地日期** `YYYYMMDD`（`localDateStamp()`）；
- `backend/src/services/parser.service.js` 保存上传/下载票据改用上述工具，最终路径为：
  `<存储根目录>/<本地日期>/<sha256>.<ext>`；
- `backend/src/config/env.js`：`FILE_STORAGE_ROOT` 不再是必填项，默认 `files`；
- `backend/.env.example`：示例改为 `FILE_STORAGE_ROOT=files` 并补充说明；
- `.gitignore` 增加 `files/`，避免票据文件被提交。

## 部署步骤（服务器 `C:\Apps\Medical`）

1. 用更新包覆盖 `backend`（无新增依赖、无数据库变更、前端无改动）。
2. 检查 `C:\Apps\Medical\backend\.env` 中的 `FILE_STORAGE_ROOT`：
   - 如果原来是 `.`、`./`，或写的是 `C:\Apps\Medical`（主目录绝对路径）：**无需修改**，新代码会自动落到 `C:\Apps\Medical\files`；
   - 如果写的是其他绝对路径（如 `D:\MedicalReimbursement`）：文件会继续存到那里；想统一到主目录下，请改成 `FILE_STORAGE_ROOT=files`（或删除该行使用默认值）。
3. 把已生成的日期目录移入 `files`（PowerShell，先查看再移动）：

```powershell
cd C:\Apps\Medical
New-Item -ItemType Directory -Force -Path .\files | Out-Null
Get-ChildItem -Directory | Where-Object { $_.Name -match '^\d{8}$' } | Select-Object Name
# 把下面 20261225 换成上一步实际列出的目录名（存在多个则逐个移动）
Move-Item -Path .\20261225 -Destination .\files\
```

4. 重启后端服务（Windows 服务 / pm2 / 命令行）。

## 验证

1. 打开「报销申请」，用扫描枪扫描一张二维码发票（或上传票据文件）。
2. 确认新文件位于 `C:\Apps\Medical\files\<当天YYYYMMDD>\<sha256>.pdf` 之类的路径；
3. 确认 `C:\Apps\Medical`（以及启动目录）下**不再**新增日期命名的文件夹。

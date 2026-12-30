# 票据文件存储目录规则 —— 现状说明

> 本文由最新代码重新生成。核心：票据统一存到 `<存储根目录>/<本地日期 YYYYMMDD>/<sha256>.<ext>`，默认存储根目录为 `<项目主目录>/files`。

## 一、规则（`backend/src/utils/storage.js`）

| 函数 | 规则 |
|---|---|
| `resolveStorageRoot(raw = process.env.FILE_STORAGE_ROOT)` | 未配置、空值、`.`、`./`，或绝对路径恰好等于项目主目录 → `<项目主目录>/files`；相对路径（如 `files`、`data/invoices`）→ 相对**项目主目录**解析（不受 Node 启动目录 cwd 影响）；其他绝对路径（如 `D:/MedicalReimbursement`）按原样使用 |
| `resolveStoredPath(relativePath, root)` | 拼接绝对路径并拒绝越界（`..` 穿越、绝对路径注入）；非法时抛错 |
| `localDateStamp(date)` | 按服务器本地时区生成 `YYYYMMDD`（避免 UTC 跨日：东八区 0～8 点不会归到前一天） |

`BACKEND_ROOT` = `<主目录>/backend`；`PROJECT_ROOT` = `<主目录>`；`DEFAULT_STORAGE_ROOT` = `<主目录>/files`。

## 二、文件保存流程（`src/services/parser.service.js` → `saveUploadedFile`）

1. 类型校验：只允许 `application/pdf`、`image/jpeg`、`image/png`、`image/webp`、`application/octet-stream`，或扩展名为 `.ofd`；否则 `FILE_TYPE_NOT_ALLOWED`。
2. 大小校验：`file.size > MAX_UPLOAD_MB * 1024 * 1024` 拒绝（`FILE_TOO_LARGE`）。
3. 命名：取文件 SHA-256 作为文件名，扩展名沿用原文件（无扩展名用 `bin`）。
4. 落盘：`<存储根目录>/<localDateStamp>/<sha256>.<ext>`，目录不存在时递归创建；使用 `flag: 'wx'`，已存在则视为幂等成功（同一文件重复保存不产生重复文件）。
5. 返回：`{ relativePath, storageName, sha256, size, type, originalName }`（相对路径使用当前系统分隔符）。

## 三、配置

- `backend/.env`：`FILE_STORAGE_ROOT=files`（默认值；`.env.example` 已给出）。
- `.gitignore` 已忽略 `files/`，避免票据文件被提交。
- 远程下载同样受 `MAX_UPLOAD_MB` 限制（`downloadRemote` 按流累计字节数校验）。

## 四、测试

`backend/tests/storage.test.js`：存储根目录基准、相对/绝对路径解析、`.` 与主目录归一、越界路径拒绝、本地日期戳。

## 五、部署与验证

1. 确认运行 Node 的 Windows 账户对 `<存储根目录>` 有读写权限。
2. 上传或扫描一张票据，确认文件生成在 `<存储根目录>/<当天 YYYYMMDD>/<sha256>.<ext>`。
3. 确认 `<项目主目录>` 根下不再生成日期命名的目录。
4. 若历史版本曾在主目录生成 `YYYYMMDD` 目录，可手动移入 `files` 下。

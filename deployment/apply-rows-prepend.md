# 报销申请页连续扫码/上传/粘贴自动新增首行 —— 升级说明

## 需求

在「报销申请」页执行扫描枪扫码、上传（二维码图片/网址票据 PDF 解析）、粘贴发票文本后，解析结果自动填在首行。现支持连续操作：每解析一张新发票，自动在表格最上面插入新行并填入解析结果，之前已解析的行依次下移；新发票始终显示在第一行。

## 实现说明（仅前端）

- 新增 `frontend/src/utils/invoiceRows.js`：
  - `createInvoiceRow()`：生成空白发票行；
  - `isBlankInvoiceRow(row)`：判断一行是否完全空白（姓名、号码、日期、现金支付、自付均为空/0）；
  - `applyParsedToInvoiceRow(row, parsed)`：把解析结果（发票号码、日期、交款人姓名、自付/总额）写入行；
  - `insertParsedRow(rows, parsed, createRow)`：
    - 表格顶部是**空白占位行**（页面初始行、清除内容后的行或“新增发票”产生的空行）→ 直接复用该行填入，不会留下多余空行；
    - 表格顶部**已有内容**（连续扫码/连续上传/连续粘贴）→ 在顶部 `unshift` 插入新行并填入，原有各行整体下移。
- `frontend/src/views/ApplyView.vue`：
  - 所有解析入口（扫描枪全局捕获/自动解析、粘贴文本解析、二维码图片识别、网址 PDF 票据解析）统一走 `applyParsed` → `insertParsedRow`，均实现“新发票插最上面一行”；
  - `addRow` 与 `makeBlankRow` 统一建行逻辑并修正行动态监听绑定，连续解析后报销类型自动判定照常生效；
  - 提示文案由“已填入首行”改为“已插入首行”，按钮改为“辅助解析并插入首行”。
- 新增 `frontend/tests/invoiceRows.test.js`（5 组用例：连续插入顺序、空白占位行复用、不覆盖手填行、金额映射、空白行判定）。

无后端改动、无数据库变更、无新增依赖。

## 部署步骤（服务器 `C:\Apps\Medical`）

1. 覆盖以下文件（或解压更新包整包覆盖）：
   - `frontend/src/utils/invoiceRows.js`（新增）
   - `frontend/src/views/ApplyView.vue`
   - `frontend/tests/invoiceRows.test.js`（仅测试，可不部署）
   - `frontend/dist/`（更新包内已构建好，可直接替换整个目录）
2. 仅前端改动，无需重启后端；也可在 `C:\Apps\Medical\frontend` 执行 `npm run build` 自行构建。
3. 浏览器强制刷新（Ctrl+F5）；如 Nginx/IIS 有缓存请清理站点缓存。

## 验证

1. 正常登录进入「报销申请」页（初始一行空白）：
   - 第 1 次扫码/粘贴/上传：结果填入这一行；
   - 第 2 次：表格变为 2 行，新发票在第 1 行，第 1 张在第 2 行；
   - 第 3 次：新发票在第 1 行，其余依次下移；连续 3 次后共 3 行，顺序为 3、2、1，无多余空白行；
2. 手动在某行修改字段后再扫码：已填写的行不被覆盖，新解析结果插入到最上面新行；
3. 点击“清除内容”后剩 1 行空白，再次扫码直接填入该行；
4. 每行报销姓名匹配员工/子女身份后，报销类型、预计报销、合计金额与提交均按多行正常计算。

## 回滚

还原 `frontend/src/views/ApplyView.vue` 旧版本、删除 `frontend/src/utils/invoiceRows.js` 与 `frontend/tests/invoiceRows.test.js`，并用旧 `frontend/dist` 覆盖（或重新构建）。无数据影响。

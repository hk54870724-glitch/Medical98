# 企业医药费报销系统 - 后端最终版基础工程

## 已实现
- 登录 / Session / RBAC
- 员工查询
- 年度账套
- 年度额度
- 报销分类、类型、固定比例
- 报销申请事务
- 发票全局查重
- 职工/子女/退休人员识别
- 男职工单数年、女职工双数年
- 发票日期及员工生命周期校验
- 个人自付 × 报销比例
- 已通过 + 待审批额度占用
- 逐票审批 / 批量审批
- 驳回释放发票
- 管理员账套、规则、员工、子女、账号、系统参数
- CSV 导入
- 主数据 Excel 导入（员工 / 子女 / 员工账号，含预检与幂等更新）
- 文本解析、文件保存、URL代理基础网关

## 主数据 Excel 导入

从 Excel（.xlsx）导入员工、子女与员工账号，默认只做校验（dry-run），确认后再写库。

```bash
npm run template:master                      # 生成导入模板 master-data-template.xlsx
npm run import:master -- 数据.xlsx --inspect  # 只看文件结构、Sheet 识别与列映射结果
npm run import:master -- 数据.xlsx            # dry-run 校验并打印错误清单
npm run import:master -- 数据.xlsx --apply --password=Init1234   # 正式导入
```

- 一个工作簿可含三个 Sheet：员工、子女、员工账号（Sheet 名含对应关键字即自动识别，也可用 `--sheets=employees=名单` 显式指定）。
- 幂等键：员工=工号；子女=员工工号+子女姓名+出生日期；账号=用户名。已存在则更新，可重复执行。
- 账号默认按“用户名=工号”为全部导入员工建号（EMPLOYEE 角色，首次登录强制改密）；已存在的 ADMIN/HR/FINANCE 账号一律跳过。
- 表头支持常见中文别名（工号/员工编号/人员编号…、部门/科室…、入职日期/入职时间…），也可用 `--map=map.json` 覆盖。
- 日期支持 `2026-09-01`、`2026/9/1`、`2026.9.1`、`20260901`、`2026年9月1日` 与 Excel 日期单元格。

## 运行
1. `npm ci`
2. `copy .env.example .env`
3. 配置 DATABASE_URL、SESSION_SECRET、FILE_STORAGE_ROOT
4. `npm run init`
5. `npm start`

## 注意
PDF/OFD真实解析、真实OCR识别需要在部署机继续接入对应解析库或OCR服务；本版本提供统一网关边界与文本正则兜底，不能把“未接入OCR服务”误认为已完成真实OCR识别。

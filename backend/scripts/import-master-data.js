// 主数据（员工 / 子女 / 员工账号）从 Excel 迁入的命令行工具
//
// 用法：
//   node scripts/import-master-data.js <file.xlsx> [选项]
//
// 选项：
//   --inspect                  只打印工作簿结构（Sheet、表头、映射结果、样例行），不校验不写库
//   --apply                    真正写库（默认只做 dry-run 校验）
//   --password=<初始密码>       统一初始密码，--apply 时必填（需≥8位且含大小写字母和数字）
//   --sheets=员工=名单,子女=亲属  显式指定 Sheet 用途（key: employees|children|users）
//   --map=<map.json>           覆盖列映射，例如 {"employees":{"employeeNo":"员工编码"}}
//   --skip-invalid             跳过校验失败的行（默认只要有错误就整体不写库）
//   --reset-passwords          已存在的员工账号也重置为初始密码（默认不动其密码）
//   --template[=out.xlsx]      生成导入模板文件并退出
//   --help                     显示帮助

import 'dotenv/config';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { pool } from '../src/db/pool.js';
import { assertPasswordPolicy, importMasterData, parseMasterData, previewChanges } from '../src/services/master-data-import.service.js';
import { readWorkbook } from '../src/utils/xlsx.js';

const KINDS = ['employees', 'children', 'users'];
const KIND_LABEL = { employees: '员工', children: '子女', users: '账号', roster: '员工+子女合并表' };

function parseArgs(argv) {
  const args = { file: null, inspect: false, apply: false, password: null, sheetMap: {}, columnMap: {}, skipInvalid: false, resetPasswords: false, template: null, help: false };
  for (const raw of argv) {
    if (raw === '--help' || raw === '-h') { args.help = true; continue; }
    if (raw === '--inspect') { args.inspect = true; continue; }
    if (raw === '--apply') { args.apply = true; continue; }
    if (raw === '--skip-invalid') { args.skipInvalid = true; continue; }
    if (raw === '--reset-passwords') { args.resetPasswords = true; continue; }
    if (raw.startsWith('--password=')) { args.password = raw.slice(11); continue; }
    if (raw === '--template') { args.template = 'master-data-template.xlsx'; continue; }
    if (raw.startsWith('--template=')) { args.template = raw.slice(11); continue; }
    if (raw.startsWith('--map=')) {
      const mapPath = raw.slice(6);
      args.columnMap = JSON.parse(readFileSync(mapPath, 'utf8'));
      continue;
    }
    if (raw.startsWith('--sheets=')) {
      // 形如：--sheets=employees=员工名单,children=子女名单
      for (const pair of raw.slice(9).split(',')) {
        const [kind, sheetName] = pair.split('=');
        const key = String(kind ?? '').trim();
        const value = String(sheetName ?? '').trim();
        if (!KINDS.includes(key) || !value) throw new Error(`--sheets 参数无效：${pair}（应为 employees=Sheet名）`);
        args.sheetMap[value] = key;
      }
      continue;
    }
    if (raw.startsWith('--')) throw new Error(`未知参数：${raw}`);
    if (!args.file) args.file = raw;
  }
  return args;
}

const HELP = `主数据 Excel 导入工具

用法: node scripts/import-master-data.js <file.xlsx> [选项]

选项:
  --inspect                只打印工作簿结构与识别结果（不校验、不写库）
  --apply                  真正写库（默认仅 dry-run 校验）
  --password=<初始密码>     统一初始密码（--apply 时必填，≥8位且含大小写字母与数字）
  --sheets=employees=员工名单,children=子女名单,users=账号名单
                           显式指定 Sheet 用途，Sheet 名无法自动识别时使用
  --map=<map.json>         覆盖列映射，例如 {"employees":{"employeeNo":"员工编码"}}
  --skip-invalid           跳过校验失败的行（默认有错误则不写库）
  --reset-passwords        已存在的员工账号也重置为初始密码
  --template[=out.xlsx]    生成导入模板文件并退出
  --help                   显示本帮助

导入规则:
  员工   按“工号”唯一键 upsert（存在则更新姓名/性别/部门/入职离职日期/状态/启用）
  子女   按“员工工号 + 子女姓名 + 出生日期”唯一键 upsert；有“子女报销失效日”时自动置为停用并记录失效日
  账号   默认给全部导入员工按“用户名=工号”建号（EMPLOYEE 角色，首次登录强制改密）；
         若提供账号 Sheet，可覆盖其中的角色/初始密码/启用状态；
         已存在的非员工账号（ADMIN/HR/FINANCE）一律跳过不改动。
  合并表 单 Sheet 内同时含员工与子女列（一行一名员工，最多一名子女）时自动拆分；
         无“状态”列但“部门”为“退休”的按退休人员（RETIRED）导入。
`;

function printWorkbookStructure(sheets) {
  console.log('工作簿结构：');
  for (const sheet of sheets) {
    console.log(`  - Sheet「${sheet.name}」 有效行数 ${sheet.rows.length}`);
  }
}

function printDetection(sheets, parsed) {
  console.log('\nSheet 识别：');
  for (const info of parsed.sheetInfo) {
    console.log(`  - 「${info.name}」 → ${KIND_LABEL[info.kind] ?? info.kind}（行数 ${info.rowCount}）`);
  }
  console.log('\n表头与列映射：');
  for (const [kind, header] of Object.entries(parsed.headerRows)) {
    const fields = Object.entries(header.columns).map(([field, idx]) => `${field}=第${idx + 1}列`).join('，') || '无';
    console.log(`  - ${KIND_LABEL[kind] ?? kind} Sheet「${header.sheet}」表头在第 ${header.headerRowIndex + 1} 行：${fields}`);
  }
  console.log('\n样例行（前 3 条）：');
  for (const kind of KINDS) {
    const list = parsed[kind];
    if (!list?.length) continue;
    console.log(`  - ${KIND_LABEL[kind]}：`);
    for (const row of list.slice(0, 3)) {
      const { rowNumber, pick, row: _raw, ...fields } = row;
      console.log(`      第${rowNumber}行 ${JSON.stringify(fields)}`);
    }
  }
  console.log(`\n解析结果：员工 ${parsed.employees.length} 条，子女 ${parsed.children.length} 条，账号 ${parsed.users.length} 条`);
}

function printReport(parsed, { apply, skipInvalid }) {
  console.log(`\n校验结果：员工 ${parsed.employees.length} 条，子女 ${parsed.children.length} 条，账号 ${parsed.users.length} 条`);
  if (parsed.warnings.length) {
    console.log(`\n提示（${parsed.warnings.length} 条）：`);
    for (const w of parsed.warnings.slice(0, 20)) console.log(`  ! ${w}`);
    if (parsed.warnings.length > 20) console.log(`  ... 其余 ${parsed.warnings.length - 20} 条已省略`);
  }
  if (parsed.errors.length) {
    console.log(`\n错误（${parsed.errors.length} 条）：`);
    for (const e of parsed.errors.slice(0, 30)) console.log(`  x [${e.sheet} 第${e.row}行] ${e.message}`);
    if (parsed.errors.length > 30) console.log(`  ... 其余 ${parsed.errors.length - 30} 条已省略`);
    console.log(apply && !skipInvalid
      ? '\n存在错误，已中止写库（如需跳过错误行请加 --skip-invalid）'
      : '\n存在错误，请修正后重试（加 --skip-invalid 可跳过这些行）');
    return false;
  }
  if (!apply) console.log('\n[dry-run] 校验通过，未写库。确认无误后加 --apply 执行导入。');
  return true;
}

function printPreview(preview) {
  console.log('\n与数据库比对（只读，写入前预览）：');
  const line = (label, g) => console.log(`  ${label}：新增 ${g.insert}，更新 ${g.update}，无变化 ${g.unchanged}${g.skipped === undefined ? '' : `，跳过（非员工账号）${g.skipped}`}`);
  line('员工', preview.employees);
  line('子女', preview.children);
  line('账号', preview.users);
  for (const [label, group] of [['员工', preview.employees], ['子女', preview.children], ['账号', preview.users]]) {
    if (!group.sample.length) continue;
    console.log(`  ${label}差异样例：`);
    for (const s of group.sample) console.log(`    ${s}`);
  }
  for (const w of preview.warnings) console.log(`  ! ${w}`);
}

function filterValidRows(parsed) {
  const badRows = new Set(parsed.errors.map(e => `${e.sheet}#${e.row}`));
  const sheetsOf = (...kinds) => kinds.map(k => parsed.headerRows[k]?.sheet).filter(Boolean);
  const keep = (list, sheetNames) => list.filter(row => !sheetNames.some(name => badRows.has(`${name}#${row.rowNumber}`)));
  return {
    employees: keep(parsed.employees, sheetsOf('employees', 'roster')),
    children: keep(parsed.children, sheetsOf('children', 'roster')),
    users: keep(parsed.users, sheetsOf('users'))
  };
}

async function writeTemplate(target) {
  const wb = new ExcelJS.Workbook();
  const sheets = [
    {
      name: '员工',
      headers: ['工号*', '姓名*', '性别*', '部门', '入职日期*', '离职日期', '状态', '启用'],
      sample: ['5000107', '张三', '男', '品质', '2015-10-21', '', '在职', '是']
    },
    {
      name: '子女',
      headers: ['工号*', '子女姓名*', '性别', '出生日期', '启用'],
      sample: ['5000107', '张小宝', '男', '2018-05-01', '是']
    },
    {
      name: '员工账号',
      headers: ['用户名*', '角色', '初始密码', '启用'],
      sample: ['5000107', 'EMPLOYEE', '', '是']
    }
  ];
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    ws.addRow(s.headers);
    ws.addRow(s.sample);
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((col, i) => { col.width = Math.max(12, String(s.headers[i]).length * 2 + 4); });
  }
  const notes = wb.addWorksheet('填写说明');
  [
    ['列/表', '说明'],
    ['员工 Sheet', '每行一名员工；工号为唯一键，已存在则更新。性别：男/女（或 M/F）。状态：在职/离职/退休（或 ACTIVE/RESIGNED/RETIRED），留空按在职。启用：是/否，留空按是。'],
    ['子女 Sheet', '每行一名子女；工号需对应员工 Sheet 或库中已有员工。同一员工的子女按“姓名+出生日期”判重。'],
    ['员工账号 Sheet', '可省略。省略时系统按“用户名=工号”为全部导入员工自动建号（EMPLOYEE 角色）。需要创建 HR/FINANCE/ADMIN 账号时在此填写。'],
    ['初始密码', '账号 Sheet 的“初始密码”留空时使用命令行 --password 传入的统一初始密码；所有新建账号首次登录必须改密。'],
    ['日期格式', '支持 2026-09-01、2026/9/1、2026.9.1、20260901、2026年9月1日，也支持 Excel 日期单元格。'],
    ['注意', '人员状态为“退休”的员工会按退休人员规则参与报销；离职员工需填写离职日期。'],
    ['', ''],
    ['', '']
  ].forEach(row => notes.addRow(row));
  notes.getRow(1).font = { bold: true };
  notes.getColumn(1).width = 14;
  notes.getColumn(2).width = 100;
  await wb.xlsx.writeFile(target);
  console.log(`模板已生成：${path.resolve(target)}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }
  if (args.template) { await writeTemplate(args.template); return; }
  if (!args.file) { console.log(HELP); throw new Error('缺少 Excel 文件路径'); }
  if (!existsSync(args.file)) throw new Error(`文件不存在：${args.file}`);
  if (!args.file.toLowerCase().endsWith('.xlsx')) throw new Error('仅支持 .xlsx 文件（.xls 请先用 Excel 另存为 .xlsx）');
  if (args.apply) {
    if (!args.password) throw new Error('--apply 时必须通过 --password=<初始密码> 指定统一初始密码');
    assertPasswordPolicy(args.password);
  }

  const sheets = await readWorkbook(args.file);
  if (args.inspect) {
    printWorkbookStructure(sheets);
    const parsed = parseMasterData(sheets, { sheetMap: args.sheetMap, columnMap: args.columnMap });
    printDetection(sheets, parsed);
    console.log('\n（--inspect 模式：未做校验、未写库）');
    return;
  }

  const parsed = parseMasterData(sheets, { sheetMap: args.sheetMap, columnMap: args.columnMap });
  const ok = printReport(parsed, { apply: args.apply, skipInvalid: args.skipInvalid });
  if (!ok) { process.exitCode = 1; return; }

  const rows = args.skipInvalid ? filterValidRows(parsed) : parsed;
  printPreview(await previewChanges({ employees: rows.employees, children: rows.children, users: rows.users }));
  if (!args.apply) return;

  const stats = await importMasterData({
    operatorUserId: null,
    employees: rows.employees,
    children: rows.children,
    users: rows.users,
    defaultPassword: args.password,
    resetPasswords: args.resetPasswords,
    source: path.basename(args.file)
  });
  console.log('\n导入完成：');
  console.log(`  员工：新增 ${stats.employees.inserted}，更新 ${stats.employees.updated}`);
  console.log(`  子女：新增 ${stats.children.inserted}，更新 ${stats.children.updated}`);
  console.log(`  账号：新增 ${stats.users.inserted}，更新 ${stats.users.updated}，跳过（非员工账号）${stats.users.skipped}`);
  console.log('  全部新建账号首次登录需修改密码。');
}

main()
  .catch(err => {
    console.error(`\n执行失败：${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => { await pool.end(); });

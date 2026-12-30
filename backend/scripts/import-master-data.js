// 主数据（统一员工账号 / 子女）从 Excel 迁入的命令行工具
//
// 用法：
//   node scripts/import-master-data.js <file.xlsx> [选项]
//
// 选项：
//   --inspect                  只打印工作簿结构（Sheet、表头、映射结果、样例行），不校验不写库
//   --apply                    真正写库（默认只做 dry-run 校验）
//   --password=<初始密码>       统一初始密码，--apply 时必填（需满足密码策略）
//   --sheets=accounts=名单,children=亲属  显式指定 Sheet 用途（key: accounts|children|users|employees|roster）
//   --map=<map.json>           覆盖列映射，例如 {"accounts":{"employeeNo":"员工编码"}}
//   --skip-invalid             跳过校验失败的行（默认只要有错误就整体不写库）
//   --reset-passwords          已存在的账号也重置为初始密码（默认不动其密码）
//   --template[=out.xlsx]      生成导入模板文件并退出
//   --help                     显示帮助

import 'dotenv/config';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { pool } from '../src/db/pool.js';
import { TEMPLATE_SHEETS, assertPasswordPolicy, importMasterData, parseMasterData, previewChanges } from '../src/services/master-data-import.service.js';
import { readWorkbook } from '../src/utils/xlsx.js';

const KINDS = ['accounts', 'children', 'users', 'employees', 'roster'];
const KIND_LABEL = { accounts: '员工账号', employees: '员工', children: '子女', users: '旧账号覆盖', roster: '员工+子女合并表' };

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
      for (const pair of raw.slice(9).split(',')) {
        const [kind, sheetName] = pair.split('=');
        const key = String(kind ?? '').trim();
        const value = String(sheetName ?? '').trim();
        if (!KINDS.includes(key) || !value) throw new Error(`--sheets 参数无效：${pair}（应为 accounts=Sheet名）`);
        args.sheetMap[value] = key;
      }
      continue;
    }
    if (raw.startsWith('--')) throw new Error(`未知参数：${raw}`);
    if (!args.file) args.file = raw;
  }
  return args;
}

const HELP = `主数据 Excel 导入工具（统一账号模型）

用法: node scripts/import-master-data.js <file.xlsx> [选项]

选项:
  --inspect                只打印工作簿结构与识别结果（不校验、不写库）
  --apply                  真正写库（默认仅 dry-run 校验）
  --password=<初始密码>     统一初始密码（--apply 时必填，需满足密码策略）
  --sheets=accounts=员工账号,children=子女
                           显式指定 Sheet 用途，Sheet 名无法自动识别时使用
  --map=<map.json>         覆盖列映射，例如 {"accounts":{"employeeNo":"员工编码"}}
  --skip-invalid           跳过校验失败的行（默认有错误则不写库）
  --reset-passwords        已存在的账号也重置为初始密码
  --template[=out.xlsx]    生成导入模板文件并退出
  --help                   显示本帮助

导入规则（统一模型：每条记录同时包含登录账号与员工资料）:
  员工账号 Sheet  按“工号”唯一键 upsert；字段：工号、姓名、性别、部门、员工属性、入职日期、离职日期、状态、用户名、角色、初始密码、启用。
                  用户名留空默认=工号；角色留空默认 EMPLOYEE；存量账号的用户名/角色留空时保留原值。
                  不论在职/退休/离职/停用均保留账号，启用列控制账号与员工统一启停状态。
  子女 Sheet      按“员工工号 + 子女姓名 + 出生日期”唯一键 upsert；有“子女报销失效日”时自动置为停用并记录失效日。
  兼容旧格式      仍支持旧版「员工」「员工账号」分离 Sheet 与员工+子女合并花名册，导入时自动合并为统一账号；
                  仅出现在旧账号 Sheet 的管理账号将自动补齐基础员工资料。
`;

function printWorkbookStructure(sheets) {
  console.log('工作簿结构：');
  for (const sheet of sheets) console.log(`  - Sheet「${sheet.name}」 有效行数 ${sheet.rows.length}`);
}

function printDetection(sheets, parsed) {
  console.log('\nSheet 识别：');
  for (const info of parsed.sheetInfo) console.log(`  - 「${info.name}」 → ${KIND_LABEL[info.kind] ?? info.kind}（行数 ${info.rowCount}）`);
  console.log('\n表头与列映射：');
  for (const [kind, header] of Object.entries(parsed.headerRows)) {
    const fields = Object.entries(header.columns).map(([field, idx]) => `${field}=第${idx + 1}列`).join('，') || '无';
    console.log(`  - ${KIND_LABEL[kind] ?? kind} Sheet「${header.sheet}」表头在第 ${header.headerRowIndex + 1} 行：${fields}`);
  }
  console.log('\n样例行（前 3 条）：');
  for (const kind of ['accounts', 'children']) {
    const list = parsed[kind];
    if (!list?.length) continue;
    console.log(`  - ${KIND_LABEL[kind]}：`);
    for (const row of list.slice(0, 3)) {
      const { rowNumber, ...fields } = row;
      console.log(`      第${rowNumber}行 ${JSON.stringify(fields)}`);
    }
  }
  console.log(`\n解析结果：员工账号 ${parsed.accounts.length} 条，子女 ${parsed.children.length} 条`);
}

function printReport(parsed, { apply, skipInvalid }) {
  console.log(`\n校验结果：员工账号 ${parsed.accounts.length} 条，子女 ${parsed.children.length} 条`);
  if (parsed.warnings.length) {
    console.log(`\n提示（${parsed.warnings.length} 条）：`);
    for (const w of parsed.warnings.slice(0, 20)) console.log(`  ! ${w}`);
    if (parsed.warnings.length > 20) console.log(`  ... 其余 ${parsed.warnings.length - 20} 条已省略`);
  }
  if (parsed.errors.length) {
    console.log(`\n错误（${parsed.errors.length} 条）：`);
    for (const e of parsed.errors.slice(0, 30)) console.log(`  x [${e.sheet} 第${e.row}行] ${e.message}`);
    if (parsed.errors.length > 30) console.log(`  ... 其余 ${parsed.errors.length - 30} 条已省略`);
    console.log(apply && !skipInvalid ? '\n存在错误，已中止写库（如需跳过错误行请加 --skip-invalid）' : '\n存在错误，请修正后重试（加 --skip-invalid 可跳过这些行）');
    return false;
  }
  if (!apply) console.log('\n[dry-run] 校验通过，未写库。确认无误后加 --apply 执行导入。');
  return true;
}

function printPreview(preview) {
  console.log('\n与数据库比对（只读，写入前预览）：');
  const line = (label, g) => console.log(`  ${label}：新增 ${g.insert}，更新 ${g.update}，无变化 ${g.unchanged}`);
  line('员工账号', preview.accounts);
  line('子女', preview.children);
  for (const [label, group] of [['员工账号', preview.accounts], ['子女', preview.children]]) {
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
    accounts: keep(parsed.accounts, sheetsOf('accounts', 'employees', 'roster')),
    children: keep(parsed.children, sheetsOf('children', 'roster'))
  };
}

async function writeTemplate(target) {
  const wb = new ExcelJS.Workbook();
  for (const s of TEMPLATE_SHEETS) {
    const ws = wb.addWorksheet(s.name);
    ws.addRow(s.headers);
    ws.addRow(s.sample);
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((col, i) => { col.width = Math.max(12, String(s.headers[i]).length * 2 + 4); });
  }
  const notes = wb.addWorksheet('填写说明');
  [
    ['列/表', '说明'],
    ['员工账号 Sheet', '每行一个账号（同时包含员工资料与登录账号）；工号为唯一键，已存在则更新。性别：男/女（或 M/F）。状态：在职/离职/退休（或 ACTIVE/RESIGNED/RETIRED），留空按在职。启用：是/否，留空按是。员工属性：管理/直接员工/间接员工，留空默认直接员工。'],
    ['用户名/角色', '用户名留空默认等于工号；角色可选 EMPLOYEE/HR/FINANCE/ADMIN，留空默认 EMPLOYEE。管理角色可本人申请并代他人申请。更新已有账号时用户名/角色留空则保留库中现值。'],
    ['初始密码', '“初始密码”留空时使用命令行 --password 传入的统一初始密码；所有新建账号首次登录必须改密，已有账号默认不改密码（加 --reset-passwords 可统一重置）。'],
    ['子女 Sheet', '每行一名子女；工号需对应员工账号 Sheet 或库中已有账号。同一账号的子女按“姓名+出生日期”判重。“子女报销失效日”填写后该子女自动置为停用并记录失效日；留空则按“启用”列（是/否）判断。'],
    ['兼容旧格式', '仍支持旧版「员工」「员工账号」分离表与员工+子女合并花名册，导入时自动合并为统一账号；推荐使用本模板的两表格式。'],
    ['日期格式', '支持 2026-09-01、2026/9/1、2026.9.1、20260901、2026年9月1日，也支持 Excel 日期单元格。'],
    ['注意', '人员状态为“退休”的员工按退休人员规则参与报销；离职员工建议填写离职日期并停用账号。'],
    ['', '']
  ].forEach(row => notes.addRow(row));
  notes.getRow(1).font = { bold: true };
  notes.getColumn(1).width = 16;
  notes.getColumn(2).width = 110;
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
  printPreview(await previewChanges({ accounts: rows.accounts, children: rows.children }));
  if (!args.apply) return;

  const stats = await importMasterData({
    operatorUserId: null,
    accounts: rows.accounts,
    children: rows.children,
    defaultPassword: args.password,
    resetPasswords: args.resetPasswords,
    source: path.basename(args.file)
  });
  console.log('\n导入完成：');
  console.log(`  员工账号：新增 ${stats.accounts.inserted}，更新 ${stats.accounts.updated}，无变化 ${stats.accounts.unchanged}`);
  console.log(`  子女：新增 ${stats.children.inserted}，更新 ${stats.children.updated}，无变化 ${stats.children.unchanged}`);
  console.log('  全部新建账号首次登录需修改密码。');
}

main()
  .catch(err => {
    console.error(`\n执行失败：${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => { await pool.end(); });

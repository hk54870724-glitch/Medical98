// 主数据（员工 / 子女 / 员工账号）按导入格式导出为 Excel 的命令行工具
//
// 用法：
//   node scripts/export-master-data.js [输出文件.xlsx] [选项]
//
// 选项：
//   --only=employees,children,users  只导出指定 Sheet（默认全部）
//   --enabled-only                   仅导出启用员工、其子女，以及绑定到这些员工的账号
//   --help                           显示帮助
//
// 输出：不写输出文件时在当前目录生成 master-data-YYYYMMDD-HHmmss.xlsx。
// 导出的 Sheet 名、表头、枚举值与 scripts/import-master-data.js 完全一致，
// 可直接用导入工具 --inspect 查看或再次导入（导出前会先用导入解析器自检）。

import 'dotenv/config';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { pool } from '../src/db/pool.js';
import { exportMasterData, MASTER_SHEETS, SHEET_KEYS } from '../src/services/master-data-export.service.js';
import { parseMasterData } from '../src/services/master-data-import.service.js';
import { readWorkbook } from '../src/utils/xlsx.js';

const KIND_LABEL = { employees: '员工', children: '子女', users: '员工账号' };

function parseArgs(argv) {
  const args = { out: null, only: null, enabledOnly: false, help: false };
  for (const raw of argv) {
    if (raw === '--help' || raw === '-h') { args.help = true; continue; }
    if (raw === '--enabled-only') { args.enabledOnly = true; continue; }
    if (raw === '--only') throw new Error('--only 需要写成 --only=employees,children,users');
    if (raw.startsWith('--only=')) {
      const keys = raw.slice(7).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      if (!keys.length) throw new Error('--only 不能为空（可选 employees,children,users）');
      const invalid = keys.filter(k => !SHEET_KEYS.includes(k));
      if (invalid.length) throw new Error(`--only 参数无效：${invalid.join('、')}（可选 ${SHEET_KEYS.join(',')}）`);
      args.only = [...new Set(keys)];
      continue;
    }
    if (raw.startsWith('--')) throw new Error(`未知参数：${raw}`);
    if (!args.out) args.out = raw;
  }
  return args;
}

const HELP = `主数据按导入格式导出 Excel

用法: node scripts/export-master-data.js [输出文件.xlsx] [选项]

选项:
  --only=employees,children,users  只导出指定 Sheet（默认全部）
  --enabled-only                   仅导出启用员工、其子女，以及绑定到这些员工的账号
  --help                           显示本帮助

输出 Sheet 与列（与导入模板一致）:
  ${KIND_LABEL.employees}    Sheet「${MASTER_SHEETS.employees.name}」：${MASTER_SHEETS.employees.headers.join('、')}
  ${KIND_LABEL.children}    Sheet「${MASTER_SHEETS.children.name}」：${MASTER_SHEETS.children.headers.join('、')}
  ${KIND_LABEL.users} Sheet「${MASTER_SHEETS.users.name}」：${MASTER_SHEETS.users.headers.join('、')}

说明:
  1) 不指定输出文件时，在当前目录生成 master-data-YYYYMMDD-HHmmss.xlsx。
  2) 日期统一为 YYYY-MM-DD 文本；性别导出为 男/女，状态为 在职/离职/退休，启用为 是/否。
  3) 账号 Sheet 不导出密码（初始密码留空）：再次导入时已有账号不改密码，
     新建账号使用 --password 传入的统一初始密码，首次登录仍需改密。
  4) 员工属性（管理/直接/间接）、密码哈希、账号与员工的绑定关系不在导入格式中，导出不包含。
`;

function printSummary({ sheets, counts, filename, outPath }) {
  console.log(`导出完成：${outPath}`);
  console.log(`  文件名：${filename}`);
  for (const key of sheets) console.log(`  ${KIND_LABEL[key]}：${counts[key]} 条`);
}

// 自检：用导入器的真实解析逻辑回读导出文件，确认 Sheet 能被识别、校验无错误
async function selfCheck(buffer, expected, include) {
  const sheets = await readWorkbook(buffer);
  const parsed = parseMasterData(sheets);
  const problems = [];
  if (parsed.errors.length) {
    for (const e of parsed.errors.slice(0, 10)) problems.push(`[${e.sheet} 第${e.row}行] ${e.message}`);
    if (parsed.errors.length > 10) problems.push(`... 其余 ${parsed.errors.length - 10} 条`);
  }
  for (const key of include) {
    if (!parsed.headerRows[key]) problems.push(`导入器未能识别 Sheet「${MASTER_SHEETS[key].name}」`);
  }
  if (parsed.employees.length !== expected.employees) problems.push(`员工行数不一致：导出 ${expected.employees}，回读 ${parsed.employees.length}`);
  if (parsed.children.length !== expected.children) problems.push(`子女行数不一致：导出 ${expected.children}，回读 ${parsed.children.length}`);
  if (parsed.users.length !== expected.users) problems.push(`账号行数不一致：导出 ${expected.users}，回读 ${parsed.users.length}`);
  if (problems.length) throw new Error(`导出文件未通过导入解析自检：\n  - ${problems.join('\n  - ')}`);
  return parsed.warnings;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }

  if (args.out && !args.out.toLowerCase().endsWith('.xlsx')) throw new Error('输出文件必须为 .xlsx 后缀');

  const result = await exportMasterData({ include: args.only ?? undefined, enabledOnly: args.enabledOnly });

  const warnings = await selfCheck(result.buffer, result.counts, result.sheets);
  const outPath = path.resolve(args.out || result.filename);
  await writeFile(outPath, result.buffer);

  printSummary({ ...result, outPath });
  console.log(`  自检：导入解析错误 0 条，提示 ${warnings.length} 条`);
  for (const w of warnings.slice(0, 5)) console.log(`    ! ${w}`);
  if (warnings.length > 5) console.log(`    ... 其余 ${warnings.length - 5} 条已省略`);
  if (args.enabledOnly) console.log('\n（--enabled-only：仅含启用员工、其子女及绑定到这些员工的账号）');
}

main()
  .catch(err => {
    console.error(`\n执行失败：${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => { await pool.end(); });

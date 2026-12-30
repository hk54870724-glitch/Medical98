import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { readWorkbook } from '../src/utils/xlsx.js';
import { detectSheetKind, parseMasterData, TEMPLATE_SHEETS } from '../src/services/master-data-import.service.js';
import {
  MASTER_SHEETS, SHEET_KEYS, buildMasterDataWorkbook, buildMasterDataBuffer,
  mapChildRow, mapAccountRow
} from '../src/services/master-data-export.service.js';

// 模拟从数据库查出的行（pg 已把 DATE 列解析为 'YYYY-MM-DD' 文本）
// 统一账号模型：员工资料与登录账号在 accounts 中合为一条记录
const ACCOUNTS = [
  {
    employee_no: '5000107', name: '张三', gender: 'M', department: '品质', employee_category: 'DIRECT',
    hire_date: '2015-10-21', leave_date: null, employment_status: 'ACTIVE', enabled: true,
    username: '5000107', role_code: 'EMPLOYEE'
  },
  {
    employee_no: '5000111', name: '李四', gender: 'F', department: null, employee_category: 'MANAGEMENT',
    hire_date: '2019-05-06', leave_date: '2025-03-31', employment_status: 'RESIGNED', enabled: false,
    username: 'lisi', role_code: 'HR'
  },
  {
    employee_no: '0001234', name: '王五', gender: 'M', department: '退休办', employee_category: 'MANAGEMENT',
    hire_date: '1990-01-02', leave_date: null, employment_status: 'RETIRED', enabled: true,
    username: '0001234', role_code: 'EMPLOYEE'
  }
];
const CHILDREN = [
  { employee_no: '5000107', child_name: '张小宝', gender: 'M', birth_date: '2018-05-01', disabled_date: null, enabled: true },
  { employee_no: '5000107', child_name: '张二宝', gender: 'F', birth_date: '2016-02-29', disabled_date: '2026-01-01', enabled: false },
  { employee_no: '5000111', child_name: '李宝宝', gender: null, birth_date: null, disabled_date: null, enabled: false }
];

function sample(extra = {}) {
  return { accounts: ACCOUNTS, children: CHILDREN, ...extra };
}

async function readBack(opts) {
  const buffer = await buildMasterDataBuffer(sample(opts));
  const sheets = await readWorkbook(buffer);
  return { buffer, sheets, parsed: parseMasterData(sheets) };
}

test('导出结构与导入器 Sheet 识别完全一致：员工账号 / 子女', async () => {
  const { sheets } = await readBack();
  assert.deepEqual(sheets.map(s => s.name), ['员工账号', '子女']);
  assert.deepEqual(sheets.map(s => detectSheetKind(s.name, s.rows)), ['accounts', 'children']);
  assert.deepEqual(sheets.map(s => s.rows.length), [4, 4]); // 表头 + 数据行
  for (const key of SHEET_KEYS) {
    const sheet = sheets[SHEET_KEYS.indexOf(key)];
    assert.deepEqual(sheet.rows[0], MASTER_SHEETS[key].headers);
  }
});

test('单元格映射：枚举转中文、日期 YYYY-MM-DD、工号保持文本、密码不导出', async () => {
  assert.deepEqual(mapAccountRow(ACCOUNTS[0]), ['5000107', '张三', '男', '品质', '直接员工', '2015-10-21', '', '在职', '5000107', 'EMPLOYEE', '', '是']);
  assert.deepEqual(mapAccountRow(ACCOUNTS[1]), ['5000111', '李四', '女', '', '管理', '2019-05-06', '2025-03-31', '离职', 'lisi', 'HR', '', '否']);
  assert.deepEqual(mapAccountRow(ACCOUNTS[2]).slice(0, 2), ['0001234', '王五']); // 前导 0 不丢
  assert.equal(mapAccountRow({ ...ACCOUNTS[0], password_hash: '$2b$12$secret' })[10], ''); // 哈希绝不入表
  // 失效日存在时导入器一律视为停用，因此启用列写“否”
  assert.deepEqual(mapChildRow(CHILDREN[0]), ['5000107', '张小宝', '男', '2018-05-01', '', '是']);
  assert.deepEqual(mapChildRow(CHILDREN[1]), ['5000107', '张二宝', '女', '2016-02-29', '2026-01-01', '否']);
  assert.deepEqual(mapChildRow(CHILDREN[2]), ['5000111', '李宝宝', '', '', '', '否']);
});

test('往返一致：导出的工作簿经导入器解析后与源数据完全相等，且无校验错误', async () => {
  const { parsed, buffer } = await readBack();
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.sheetInfo.map(s => s.kind).join(','), 'accounts,children');

  assert.deepEqual(parsed.accounts.map(({ rowNumber, ...rest }) => rest), [
    {
      employeeNo: '5000107', name: '张三', gender: 'M', department: '品质', employeeCategory: 'DIRECT',
      hireDate: '2015-10-21', leaveDate: null, employmentStatus: 'ACTIVE', enabled: true,
      username: '5000107', roleCode: 'EMPLOYEE', password: null
    },
    {
      employeeNo: '5000111', name: '李四', gender: 'F', department: null, employeeCategory: 'MANAGEMENT',
      hireDate: '2019-05-06', leaveDate: '2025-03-31', employmentStatus: 'RESIGNED', enabled: false,
      username: 'lisi', roleCode: 'HR', password: null
    },
    {
      employeeNo: '0001234', name: '王五', gender: 'M', department: '退休办', employeeCategory: 'MANAGEMENT',
      hireDate: '1990-01-02', leaveDate: null, employmentStatus: 'RETIRED', enabled: true,
      username: '0001234', roleCode: 'EMPLOYEE', password: null
    }
  ]);
  assert.deepEqual(parsed.children.map(({ rowNumber, ...rest }) => rest), [
    { employeeNo: '5000107', childName: '张小宝', gender: 'M', birthDate: '2018-05-01', disabledDate: null, enabled: true },
    { employeeNo: '5000107', childName: '张二宝', gender: 'F', birthDate: '2016-02-29', disabledDate: '2026-01-01', enabled: false },
    { employeeNo: '5000111', childName: '李宝宝', gender: null, birthDate: null, disabledDate: null, enabled: false }
  ]);
  // 文件本身是可被 Excel 正常打开的 xlsx（zip 魔数 PK）
  assert.equal(buffer.subarray(0, 2).toString('latin1'), 'PK');
});

test('工作表以文本格式保存：工号前导 0、日期不会被 Excel 转成数字/序列', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildMasterDataBuffer(sample()));
  const ws = wb.getWorksheet('员工账号');
  assert.equal(ws.getCell(4, 1).numFmt, '@');
  assert.equal(ws.getCell(4, 1).value, '0001234'); // 第 4 行 = 第 3 条员工（工号以 0 开头）
  assert.equal(ws.getCell(4, 6).value, '1990-01-02'); // 字符串，不是 Date
  assert.equal(typeof ws.getCell(4, 6).value, 'string');
});

test('--only 指定子集：只生成所选 Sheet，且仍能被导入器解析', async () => {
  const onlyAccounts = await readBack({ include: ['accounts'] });
  assert.deepEqual(onlyAccounts.sheets.map(s => s.name), ['员工账号']);
  assert.deepEqual(onlyAccounts.parsed.errors, []);

  const noAccounts = await readBack({ include: ['children'] });
  assert.deepEqual(noAccounts.sheets.map(s => s.name), ['子女']);
  assert.deepEqual(noAccounts.parsed.errors, []);
  assert.equal(noAccounts.parsed.children.length, CHILDREN.length);
  assert.ok(noAccounts.parsed.warnings.some(w => w.includes('未提供员工数据')));
});

test('空表（0 条数据）仍保留表头，可被导入器识别且不报错', async () => {
  const { parsed } = await readBack({ accounts: [], children: [] });
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.sheetInfo.map(s => s.kind), ['accounts', 'children']);
  assert.equal(parsed.accounts.length + parsed.children.length, 0);
});

test('非法导出范围校验：未知 Sheet 名抛出明确错误', () => {
  assert.throws(() => buildMasterDataWorkbook({ include: ['unknown'] }), /无效的导出范围/);
});

test('导入模板（--template）与导出格式的 Sheet 名、列名和顺序一致（仅必填星号不同）', () => {
  assert.equal(TEMPLATE_SHEETS.length, SHEET_KEYS.length);
  for (const key of SHEET_KEYS) {
    const spec = MASTER_SHEETS[key];
    const tpl = TEMPLATE_SHEETS.find(s => s.name === spec.name);
    assert.ok(tpl, `导入模板缺少 Sheet「${spec.name}」`);
    // 去掉模板表头的必填星号后，必须与导出表头逐列相同
    assert.deepEqual(tpl.headers.map(h => h.replace(/[*＊]/g, '')), spec.headers);
    assert.equal(tpl.sample.length, spec.headers.length, `模板「${spec.name}」样例行与表头列数不一致`);
  }
  const childrenTpl = TEMPLATE_SHEETS.find(s => s.name === '子女');
  assert.deepEqual(childrenTpl.headers, ['工号*', '子女姓名*', '性别', '出生日期', '子女报销失效日', '启用']);
});

test('未传或空 include 均等价于导出全部 Sheet', () => {
  assert.equal(buildMasterDataWorkbook(sample()).worksheets.length, SHEET_KEYS.length);
  assert.equal(buildMasterDataWorkbook(sample({ include: [] })).worksheets.length, SHEET_KEYS.length);
});

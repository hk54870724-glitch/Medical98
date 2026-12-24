import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { readWorkbook } from '../src/utils/xlsx.js';
import { detectSheetKind, parseMasterData, TEMPLATE_SHEETS } from '../src/services/master-data-import.service.js';
import {
  MASTER_SHEETS, SHEET_KEYS, buildMasterDataWorkbook, buildMasterDataBuffer,
  mapChildRow, mapEmployeeRow, mapUserRow
} from '../src/services/master-data-export.service.js';

// 模拟从数据库查出的行（pg 已把 DATE 列解析为 'YYYY-MM-DD' 文本）
const EMPLOYEES = [
  { employee_no: '5000107', name: '张三', gender: 'M', department: '品质', hire_date: '2015-10-21', leave_date: null, employment_status: 'ACTIVE', enabled: true },
  { employee_no: '5000111', name: '李四', gender: 'F', department: null, hire_date: '2019-05-06', leave_date: '2025-03-31', employment_status: 'RESIGNED', enabled: false },
  { employee_no: '0001234', name: '王五', gender: 'M', department: '退休办', hire_date: '1990-01-02', leave_date: null, employment_status: 'RETIRED', enabled: true }
];
const CHILDREN = [
  { employee_no: '5000107', child_name: '张小宝', gender: 'M', birth_date: '2018-05-01', disabled_date: null, enabled: true },
  { employee_no: '5000107', child_name: '张二宝', gender: 'F', birth_date: '2016-02-29', disabled_date: '2026-01-01', enabled: false },
  { employee_no: '5000111', child_name: '李宝宝', gender: null, birth_date: null, disabled_date: null, enabled: false }
];
const USERS = [
  { username: 'admin', role_code: 'ADMIN', enabled: true },
  { username: '5000107', role_code: 'EMPLOYEE', enabled: true },
  { username: '5000111', role_code: 'EMPLOYEE', enabled: false }
];

function sample(extra = {}) {
  return { employees: EMPLOYEES, children: CHILDREN, users: USERS, ...extra };
}

async function readBack(opts) {
  const buffer = await buildMasterDataBuffer(sample(opts));
  const sheets = await readWorkbook(buffer);
  return { buffer, sheets, parsed: parseMasterData(sheets) };
}

test('导出结构与导入器 Sheet 识别完全一致：员工 / 子女 / 员工账号', async () => {
  const { sheets } = await readBack();
  assert.deepEqual(sheets.map(s => s.name), ['员工', '子女', '员工账号']);
  assert.deepEqual(sheets.map(s => detectSheetKind(s.name, s.rows)), ['employees', 'children', 'users']);
  assert.deepEqual(sheets.map(s => s.rows.length), [4, 4, 4]); // 表头 + 数据行
  for (const key of SHEET_KEYS) {
    const sheet = sheets[SHEET_KEYS.indexOf(key)];
    assert.deepEqual(sheet.rows[0], MASTER_SHEETS[key].headers);
  }
});

test('单元格映射：枚举转中文、日期 YYYY-MM-DD、工号保持文本', async () => {
  assert.deepEqual(mapEmployeeRow(EMPLOYEES[0]), ['5000107', '张三', '男', '品质', '2015-10-21', '', '在职', '是']);
  assert.deepEqual(mapEmployeeRow(EMPLOYEES[1]), ['5000111', '李四', '女', '', '2019-05-06', '2025-03-31', '离职', '否']);
  assert.deepEqual(mapEmployeeRow(EMPLOYEES[2]).slice(0, 2), ['0001234', '王五']); // 前导 0 不丢
  // 失效日存在时导入器一律视为停用，因此启用列写“否”
  assert.deepEqual(mapChildRow(CHILDREN[0]), ['5000107', '张小宝', '男', '2018-05-01', '', '是']);
  assert.deepEqual(mapChildRow(CHILDREN[1]), ['5000107', '张二宝', '女', '2016-02-29', '2026-01-01', '否']);
  assert.deepEqual(mapChildRow(CHILDREN[2]), ['5000111', '李宝宝', '', '', '', '否']);
  // 账号不导出密码（哈希绝不入表）
  assert.deepEqual(mapUserRow(USERS[0]), ['admin', 'ADMIN', '', '是']);
  assert.deepEqual(mapUserRow(USERS[1]), ['5000107', 'EMPLOYEE', '', '是']);
});

test('往返一致：导出的工作簿经导入器解析后与源数据完全相等，且无校验错误', async () => {
  const { parsed, buffer } = await readBack();
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.sheetInfo.map(s => s.kind).join(','), 'employees,children,users');

  assert.deepEqual(parsed.employees.map(({ rowNumber, ...rest }) => rest), [
    { employeeNo: '5000107', name: '张三', gender: 'M', department: '品质', hireDate: '2015-10-21', leaveDate: null, employmentStatus: 'ACTIVE', enabled: true },
    { employeeNo: '5000111', name: '李四', gender: 'F', department: null, hireDate: '2019-05-06', leaveDate: '2025-03-31', employmentStatus: 'RESIGNED', enabled: false },
    { employeeNo: '0001234', name: '王五', gender: 'M', department: '退休办', hireDate: '1990-01-02', leaveDate: null, employmentStatus: 'RETIRED', enabled: true }
  ]);
  assert.deepEqual(parsed.children.map(({ rowNumber, ...rest }) => rest), [
    { employeeNo: '5000107', childName: '张小宝', gender: 'M', birthDate: '2018-05-01', disabledDate: null, enabled: true },
    { employeeNo: '5000107', childName: '张二宝', gender: 'F', birthDate: '2016-02-29', disabledDate: '2026-01-01', enabled: false },
    { employeeNo: '5000111', childName: '李宝宝', gender: null, birthDate: null, disabledDate: null, enabled: false }
  ]);
  assert.deepEqual(parsed.users.map(({ rowNumber, ...rest }) => rest), [
    { username: 'admin', roleCode: 'ADMIN', password: null, enabled: true },
    { username: '5000107', roleCode: 'EMPLOYEE', password: null, enabled: true },
    { username: '5000111', roleCode: 'EMPLOYEE', password: null, enabled: false }
  ]);
  // 文件本身是可被 Excel 正常打开的 xlsx（zip 魔数 PK）
  assert.equal(buffer.subarray(0, 2).toString('latin1'), 'PK');
});

test('工作表以文本格式保存：工号前导 0、日期不会被 Excel 转成数字/序列', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildMasterDataBuffer(sample()));
  const ws = wb.getWorksheet('员工');
  assert.equal(ws.getCell(4, 1).numFmt, '@');
  assert.equal(ws.getCell(4, 1).value, '0001234'); // 第 4 行 = 第 3 条员工（工号以 0 开头）
  assert.equal(ws.getCell(4, 5).value, '1990-01-02'); // 字符串，不是 Date
  assert.equal(typeof ws.getCell(4, 5).value, 'string');
});

test('--only 指定子集：只生成所选 Sheet，且仍能被导入器解析', async () => {
  const onlyEmployees = await readBack({ include: ['employees'] });
  assert.deepEqual(onlyEmployees.sheets.map(s => s.name), ['员工']);
  assert.deepEqual(onlyEmployees.parsed.errors, []);

  const noEmployees = await readBack({ include: ['children', 'users'] });
  assert.deepEqual(noEmployees.sheets.map(s => s.name), ['子女', '员工账号']);
  assert.deepEqual(noEmployees.parsed.errors, []);
  assert.equal(noEmployees.parsed.children.length, CHILDREN.length);
  assert.equal(noEmployees.parsed.users.length, USERS.length);
  assert.ok(noEmployees.parsed.warnings.some(w => w.includes('未提供员工数据')));
});

test('空表（0 条数据）仍保留表头，可被导入器识别且不报错', async () => {
  const { parsed } = await readBack({ employees: [], children: [], users: [] });
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.sheetInfo.map(s => s.kind), ['employees', 'children', 'users']);
  assert.equal(parsed.employees.length + parsed.children.length + parsed.users.length, 0);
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
    // 去掉模板表头的必填星号后，必须与导出表头逐列相同（含「子女报销失效日」列）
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

import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { excelSerialToYmd, normalizeDateValue, readWorkbook } from '../src/utils/xlsx.js';
import { assertPasswordPolicy, buildColumnMap, detectSheetKind, parseMasterData } from '../src/services/master-data-import.service.js';

// 在内存里构造一个工作簿，避免测试依赖外部文件
async function buildWorkbook(sheets) {
  const wb = new ExcelJS.Workbook();
  for (const { name, rows } of sheets) {
    const ws = wb.addWorksheet(name);
    rows.forEach(r => ws.addRow(r));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const EMPLOYEE_SHEET = {
  name: '员工名单',
  rows: [
    ['公司员工花名册（2026）'],
    ['工号*', '姓名', '性别', '部门', '入职日期', '离职日期', '状态', '启用'],
    ['5000107', '张三', '男', '品质', new Date('2015-10-21T00:00:00'), '', '在职', '是'],
    ['5000111', '李四', 'F', '制造', '2019/5/6', '', '离职', '否']
  ]
};

test('读取工作簿：Sheet 名与行内容按列位置解析', async () => {
  const buffer = await buildWorkbook([EMPLOYEE_SHEET]);
  const sheets = await readWorkbook(buffer);
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, '员工名单');
  assert.equal(sheets[0].rows[1][0], '工号*');
  assert.equal(sheets[0].rows[2][0], '5000107');
});

test('日期归一化：Date 单元格、Excel 序列号、常见文本格式', () => {
  assert.equal(normalizeDateValue(new Date('2026-09-01T00:00:00')), '2026-09-01');
  assert.equal(normalizeDateValue('2026-09-01'), '2026-09-01');
  assert.equal(normalizeDateValue('2026/9/1'), '2026-09-01');
  assert.equal(normalizeDateValue('2026.9.1'), '2026-09-01');
  assert.equal(normalizeDateValue('20260901'), '2026-09-01');
  assert.equal(normalizeDateValue('2026年9月1日'), '2026-09-01');
  assert.equal(normalizeDateValue(45901), '2025-09-01'); // Excel 序列号
  assert.equal(normalizeDateValue('2026'), ''); // 4 位年份不当作序列号
  assert.equal(normalizeDateValue(''), '');
  assert.equal(normalizeDateValue('2026-02-30'), ''); // 非法日期
  assert.equal(excelSerialToYmd(''), null);
  assert.equal(excelSerialToYmd(45292), '2024-01-01'); // 已知对照值
});

test('Sheet 用途识别：按名称关键字，名称无法判断时用表头兜底', () => {
  assert.equal(detectSheetKind('员工名单', []), 'employees');
  assert.equal(detectSheetKind('职工花名册', []), 'employees');
  assert.equal(detectSheetKind('子女信息', []), 'children');
  assert.equal(detectSheetKind('员工账号', []), 'users');
  assert.equal(detectSheetKind('Sheet1', [['工号', '子女姓名', '出生日期']]), 'children');
  assert.equal(detectSheetKind('Sheet1', [['用户名', '角色']]), 'users');
  assert.equal(detectSheetKind('Sheet1', [['工号', '姓名']]), 'employees');
  assert.equal(detectSheetKind('Sheet1', [['备注']]), null);
});

test('表头定位：跳过标题行、兼容别名与星号括号', async () => {
  const sheets = await readWorkbook(await buildWorkbook([EMPLOYEE_SHEET]));
  const { headerRowIndex, columns } = buildColumnMap(sheets[0].rows, 'employees');
  assert.equal(headerRowIndex, 1); // 第 2 行才是表头
  assert.equal(columns.employeeNo, 0);
  assert.equal(columns.name, 1);
  assert.equal(columns.gender, 2);
  assert.equal(columns.department, 3);
  assert.equal(columns.hireDate, 4);
  assert.equal(columns.employmentStatus, 6);
});

test('员工解析：性别/状态/启用归一化 + 日期格式化', async () => {
  const sheets = await readWorkbook(await buildWorkbook([EMPLOYEE_SHEET]));
  const parsed = parseMasterData(sheets);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.employees.length, 2);
  assert.deepEqual(parsed.employees[0], {
    rowNumber: 3, employeeNo: '5000107', name: '张三', gender: 'M', department: '品质',
    hireDate: '2015-10-21', leaveDate: null, employmentStatus: 'ACTIVE', enabled: true
  });
  assert.equal(parsed.employees[1].gender, 'F'); // F → 女
  assert.equal(parsed.employees[1].hireDate, '2019-05-06'); // 2019/5/6 → 2019-05-06
  assert.equal(parsed.employees[1].employmentStatus, 'RESIGNED');
  assert.equal(parsed.employees[1].enabled, false);
});

test('员工解析：缺列/脏数据/工号重复均能给出带行号的错误', async () => {
  const buffer = await buildWorkbook([{
    name: '员工',
    rows: [
      ['工号', '姓名', '性别', '入职日期', '离职日期'],
      ['1001', '张三', '男', '2020-01-01', ''],
      ['1001', '李四', '未知', '', ''],                        // 工号重复 + 性别无法识别 + 缺入职日期
      ['', '王五', '女', '2020-01-01', ''],                    // 缺工号
      ['1004', '赵六', '女', '2023-05-01', '2020-01-01']       // 离职日期早于入职日期
    ]
  }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  const messages = parsed.errors.map(e => `第${e.row}行 ${e.message}`);
  assert.equal(parsed.employees.length, 1); // 仅第 2 行有效
  assert.ok(messages.some(m => m.includes('工号在文件中重复')));
  assert.ok(messages.some(m => m.includes('性别无法识别')));
  assert.ok(messages.some(m => m.includes('入职日期缺失')));
  assert.ok(messages.some(m => m.includes('缺少工号')));
  assert.ok(messages.some(m => m.includes('早于入职日期')));
});

test('子女解析：工号缺失、姓名缺失、出生日期错误会被拦截', async () => {
  const buffer = await buildWorkbook([{
    name: '子女信息',
    rows: [
      ['工号', '子女姓名', '性别', '出生日期'],
      ['5000107', '张小宝', '男', '2018-05-01'],
      ['5000107', '', '女', '2019-01-01'],
      ['', '李小明', '男', '2017-03-02'],
      ['5000107', '王小花', '女', '不是日期']
    ]
  }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.equal(parsed.children.length, 1);
  assert.deepEqual(parsed.children[0], { rowNumber: 2, employeeNo: '5000107', childName: '张小宝', gender: 'M', birthDate: '2018-05-01', enabled: true });
  const messages = parsed.errors.map(e => e.message);
  assert.ok(messages.some(m => m.includes('缺少子女姓名')));
  assert.ok(messages.some(m => m.includes('缺少员工工号')));
  assert.ok(messages.some(m => m.includes('出生日期无法识别')));
});

test('账号 Sheet：角色与初始密码可覆盖，非法角色报错', async () => {
  const buffer = await buildWorkbook([
    EMPLOYEE_SHEET,
    {
      name: '员工账号',
      rows: [
        ['用户名', '角色', '初始密码', '启用'],
        ['5000107', 'HR', 'Hr@123456', '是'],
        ['5000111', '', '', ''],
        ['5000999', 'BOSS', '', '']
      ]
    }
  ]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.equal(parsed.users.length, 2);
  assert.deepEqual(parsed.users[0], { rowNumber: 2, username: '5000107', roleCode: 'HR', password: 'Hr@123456', enabled: true });
  assert.equal(parsed.users[1].roleCode, 'EMPLOYEE'); // 留空默认员工角色
  assert.equal(parsed.users[1].password, null);
  assert.ok(parsed.errors.some(e => e.message.includes('角色无效')));
});

test('未提供子女/账号 Sheet 时只导入员工，并支持 --map 覆盖列名', async () => {
  const buffer = await buildWorkbook([{
    name: '数据表',
    rows: [
      ['员工编码', '员工姓名', '性别', '入职时间'],
      ['9001', '钱七', '1', '2021-03-04']
    ]
  }]);
  const sheets = await readWorkbook(buffer);
  const parsed = parseMasterData(sheets, {
    columnMap: { employees: { employeeNo: '员工编码', name: '员工姓名', gender: '性别', hireDate: '入职时间' }, children: {}, users: {} }
  });
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.employees.length, 1);
  assert.equal(parsed.employees[0].employeeNo, '9001');
  assert.equal(parsed.employees[0].gender, 'M'); // 1 → 男
  assert.equal(parsed.employees[0].hireDate, '2021-03-04');
  assert.equal(parsed.children.length, 0);
  assert.equal(parsed.users.length, 0);
});

test('未识别到任何数据 Sheet 时给出明确错误', async () => {
  const buffer = await buildWorkbook([{ name: 'Sheet1', rows: [['备注'], ['随便写点']] }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.equal(parsed.employees.length, 0);
  assert.ok(parsed.errors[0].message.includes('未找到可导入的数据 Sheet'));
});

test('仅提供子女 Sheet 时也能解析（员工按库中已有工号匹配）', async () => {
  const buffer = await buildWorkbook([{ name: '子女信息', rows: [['工号', '子女姓名', '出生日期'], ['5000107', '张小宝', '2018-05-01']] }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.children.length, 1);
  assert.ok(parsed.warnings.some(w => w.includes('未提供员工 Sheet')));
});

test('初始密码策略与账号管理保持一致', () => {
  assert.equal(assertPasswordPolicy('Verify12345'), 'Verify12345');
  assert.throws(() => assertPasswordPolicy('verify12345'), (e) => e.code === 'PASSWORD_COMPLEXITY');
  assert.throws(() => assertPasswordPolicy('Ab1'), (e) => e.code === 'PASSWORD_TOO_SHORT');
});

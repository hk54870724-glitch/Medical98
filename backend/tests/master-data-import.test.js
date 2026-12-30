import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { excelSerialToYmd, normalizeDateValue, readWorkbook } from '../src/utils/xlsx.js';
import { assertPasswordPolicy, buildColumnMap, detectSheetKind, parseMasterData } from '../src/services/master-data-import.service.js';
import { env } from '../src/config/env.js';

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

const UNIFIED_SHEET = {
  name: '员工账号',
  rows: [
    ['工号*', '姓名*', '性别*', '部门', '员工属性', '入职日期*', '离职日期', '状态', '用户名', '角色', '初始密码', '启用'],
    ['5000107', '张三', '男', '品质', '直接员工', '2015-10-21', '', '在职', 'zhangsan', 'HR', 'Hr@123456', '是'],
    ['5000111', '李四', '女', '制造', '管理', '2019-05-06', '2025-03-31', '离职', '5000111', 'EMPLOYEE', '', '否'],
    ['5000126', '王五', '男', '退休办', '管理', '1990-01-02', '', '退休', '5000126', 'EMPLOYEE', '', '是'],
    ['5000107', '重复', '男', '品质', '直接员工', '2015-10-21', '', '在职', 'dup', 'EMPLOYEE', '', '是'],
    ['5000999', '赵六', '男', '品质', '直接员工', '2020-01-01', '', '在职', 'baduser', 'BOSS', '', '是'],
    ['5000888', '钱七', '男', '品质', '直接员工', '2020-01-01', '', '在职', 'badpwd', 'EMPLOYEE', '123', '是']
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

test('Sheet 用途识别：统一员工账号表 / 旧员工 / 旧账号 / 子女 / 合并花名册', () => {
  assert.equal(detectSheetKind('员工名单', []), 'employees');
  assert.equal(detectSheetKind('职工花名册', []), 'employees');
  assert.equal(detectSheetKind('子女信息', []), 'children');
  assert.equal(detectSheetKind('员工账号', []), 'users'); // 空表按名称关键字判定为旧账号表
  assert.equal(detectSheetKind('Sheet1', [['工号', '子女姓名', '出生日期']]), 'children');
  assert.equal(detectSheetKind('Sheet1', [['用户名', '角色']]), 'users');
  assert.equal(detectSheetKind('Sheet1', [['工号', '姓名']]), 'employees');
  assert.equal(detectSheetKind('Sheet1', [['工号', '姓名', '用户名', '角色', '启用']]), 'accounts'); // 资料列+账号列 → 统一账号表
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

test('统一员工账号表：解析员工资料 + 账号字段，所有状态均生成账号', async () => {
  const sheets = await readWorkbook(await buildWorkbook([UNIFIED_SHEET]));
  const parsed = parseMasterData(sheets);
  assert.deepEqual(parsed.sheetInfo.map(s => s.kind), ['accounts']);
  assert.equal(parsed.accounts.length, 3); // 在职/离职/退休均保留账号；重复与非法行被拦截
  assert.deepEqual(parsed.accounts[0], {
    rowNumber: 2, employeeNo: '5000107', name: '张三', gender: 'M', department: '品质', employeeCategory: 'DIRECT',
    hireDate: '2015-10-21', leaveDate: null, employmentStatus: 'ACTIVE', enabled: true,
    username: 'zhangsan', roleCode: 'HR', password: 'Hr@123456'
  });
  assert.equal(parsed.accounts[1].employmentStatus, 'RESIGNED');
  assert.equal(parsed.accounts[1].enabled, false);
  assert.equal(parsed.accounts[1].roleCode, 'EMPLOYEE');
  assert.equal(parsed.accounts[1].password, null);
  assert.equal(parsed.accounts[2].employmentStatus, 'RETIRED');
  assert.equal(parsed.accounts[2].enabled, true);
  const messages = parsed.errors.map(e => e.message);
  assert.ok(messages.some(m => m.includes('工号在文件中重复')));
  assert.ok(messages.some(m => m.includes('角色无效')));
  assert.ok(messages.some(m => m.includes('初始密码至少8位')));
});

test('统一员工账号表：文件中用户名重复（未填用户名默认取工号）会被拦截', async () => {
  const buffer = await buildWorkbook([{
    name: '员工账号',
    rows: [
      ['工号', '姓名', '性别', '入职日期', '用户名', '角色'],
      ['1001', '甲', '男', '2020-01-01', 'same', 'EMPLOYEE'],
      ['1002', '乙', '女', '2020-01-01', 'same', 'EMPLOYEE'],
      ['1003', '丙', '男', '2020-01-01', '', 'EMPLOYEE'],
      ['1004', '丁', '女', '2020-01-01', '1003', 'EMPLOYEE']
    ]
  }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  const messages = parsed.errors.map(e => e.message);
  assert.ok(messages.some(m => m.includes('用户名在文件中重复：same')));
  assert.ok(messages.some(m => m.includes('用户名在文件中重复：1003')));
  assert.equal(parsed.accounts.length, 4); // 解析阶段仅做重复提示，写库前校验冲突
});

test('旧格式员工解析：默认用户名=工号，性别/状态/启用归一化 + 日期格式化', async () => {
  const sheets = await readWorkbook(await buildWorkbook([EMPLOYEE_SHEET]));
  const parsed = parseMasterData(sheets);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.accounts.length, 2);
  assert.deepEqual(parsed.accounts[0], {
    rowNumber: 3, employeeNo: '5000107', name: '张三', gender: 'M', department: '品质', employeeCategory: null,
    hireDate: '2015-10-21', leaveDate: null, employmentStatus: 'ACTIVE', enabled: true,
    username: '5000107', roleCode: null, password: null
  });
  assert.equal(parsed.accounts[1].gender, 'F'); // F → 女
  assert.equal(parsed.accounts[1].hireDate, '2019-05-06'); // 2019/5/6 → 2019-05-06
  assert.equal(parsed.accounts[1].employmentStatus, 'RESIGNED');
  assert.equal(parsed.accounts[1].enabled, false);
  assert.equal(parsed.accounts[1].username, '5000111');
});

test('旧格式员工解析：缺列/脏数据/工号重复均能给出带行号的错误', async () => {
  const buffer = await buildWorkbook([{
    name: '员工',
    rows: [
      ['工号', '姓名', '性别', '入职日期', '离职日期'],
      ['1001', '张三', '男', '2020-01-01', ''],
      ['1001', '李四', '未知', '', ''],                        // 工号重复 + 性别无法识别
      ['', '王五', '女', '2020-01-01', ''],                    // 缺工号
      ['1004', '赵六', '女', '2023-05-01', '2020-01-01']       // 离职日期早于入职日期
    ]
  }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  const messages = parsed.errors.map(e => `第${e.row}行 ${e.message}`);
  assert.equal(parsed.accounts.length, 1); // 仅第 2 行有效
  assert.ok(messages.some(m => m.includes('工号在文件中重复')));
  assert.ok(messages.some(m => m.includes('性别无法识别')));
  assert.ok(messages.some(m => m.includes('缺少工号')));
  assert.ok(messages.some(m => m.includes('早于入职日期')));
});

test('入职日期留空不报错（历史花名册退休人员常见），但会给出保留库中值的提示', async () => {
  const buffer = await buildWorkbook([{
    name: '员工',
    rows: [
      ['工号', '姓名', '性别', '部门', '入职日期'],
      ['5960009', '吴兴庭', '男', '退休', ''],
      ['5000107', '常雪荣', '男', '品质', '不是日期']
    ]
  }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.equal(parsed.accounts.length, 1); // 留空的行有效
  assert.equal(parsed.accounts[0].hireDate, null);
  assert.equal(parsed.accounts[0].employmentStatus, 'RETIRED');
  assert.ok(parsed.warnings.some(w => w.includes('未提供入职日期')));
  assert.ok(parsed.errors.some(e => e.message.includes('入职日期无法识别'))); // 填了但格式错误仍报错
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
  assert.deepEqual(parsed.children[0], { rowNumber: 2, employeeNo: '5000107', childName: '张小宝', gender: 'M', birthDate: '2018-05-01', disabledDate: null, enabled: true });
  const messages = parsed.errors.map(e => e.message);
  assert.ok(messages.some(m => m.includes('缺少子女姓名')));
  assert.ok(messages.some(m => m.includes('缺少员工工号')));
  assert.ok(messages.some(m => m.includes('出生日期无法识别')));
});

test('旧格式兼容：员工 Sheet + 旧账号 Sheet 合并为统一账号记录，角色与初始密码可覆盖', async () => {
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
  assert.equal(parsed.accounts.length, 2);
  assert.equal(parsed.accounts[0].username, '5000107');
  assert.equal(parsed.accounts[0].roleCode, 'HR');
  assert.equal(parsed.accounts[0].password, 'Hr@123456');
  assert.equal(parsed.accounts[0].enabled, true);
  assert.equal(parsed.accounts[1].username, '5000111');
  assert.equal(parsed.accounts[1].roleCode, 'EMPLOYEE'); // 留空默认员工角色
  assert.equal(parsed.accounts[1].password, null);
  assert.equal(parsed.accounts[1].enabled, false);
  assert.ok(parsed.errors.some(e => e.message.includes('角色无效')));
});

test('旧账号 Sheet 中无对应员工的独立账号：按独立管理账号导入并提示补齐基础资料', async () => {
  const buffer = await buildWorkbook([{
    name: '员工账号',
    rows: [
      ['用户名', '角色', '初始密码', '启用'],
      ['admin', 'ADMIN', '', '是']
    ]
  }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.accounts.length, 1);
  assert.deepEqual(parsed.accounts[0], {
    rowNumber: 2, employeeNo: 'admin', name: 'admin', gender: 'M', department: '系统管理', employeeCategory: 'MANAGEMENT',
    hireDate: '2000-01-01', leaveDate: null, employmentStatus: 'ACTIVE', enabled: true,
    username: 'admin', roleCode: 'ADMIN', password: null, standalone: true
  });
  assert.ok(parsed.warnings.some(w => w.includes('未提供员工数据')));
  assert.ok(parsed.warnings.some(w => w.includes('按独立账号导入')));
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
  assert.equal(parsed.accounts.length, 1);
  assert.equal(parsed.accounts[0].employeeNo, '9001');
  assert.equal(parsed.accounts[0].gender, 'M'); // 1 → 男
  assert.equal(parsed.accounts[0].hireDate, '2021-03-04');
  assert.equal(parsed.accounts[0].username, '9001'); // 未填用户名默认=工号
  assert.equal(parsed.children.length, 0);
});

test('未识别到任何数据 Sheet 时给出明确错误', async () => {
  const buffer = await buildWorkbook([{ name: 'Sheet1', rows: [['备注'], ['随便写点']] }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.equal(parsed.accounts.length, 0);
  assert.ok(parsed.errors[0].message.includes('未找到可导入的数据 Sheet'));
});

test('仅提供子女 Sheet 时也能解析（员工按库中已有工号匹配）', async () => {
  const buffer = await buildWorkbook([{ name: '子女信息', rows: [['工号', '子女姓名', '出生日期'], ['5000107', '张小宝', '2018-05-01']] }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.children.length, 1);
  assert.ok(parsed.warnings.some(w => w.includes('未提供员工数据')));
});

test('初始密码策略：默认8位非强密，可配置开启强密', () => {
  const original = env.PASSWORD_REQUIRE_COMPLEXITY;
  try {
    env.PASSWORD_REQUIRE_COMPLEXITY = false;
    assert.equal(assertPasswordPolicy('12345678'), '12345678');
    assert.equal(assertPasswordPolicy('Verify12345'), 'Verify12345');
    assert.throws(() => assertPasswordPolicy('Ab1'), (e) => e.code === 'PASSWORD_TOO_SHORT');
    env.PASSWORD_REQUIRE_COMPLEXITY = true;
    assert.throws(() => assertPasswordPolicy('12345678'), (e) => e.code === 'PASSWORD_COMPLEXITY');
    assert.throws(() => assertPasswordPolicy('verify12345'), (e) => e.code === 'PASSWORD_COMPLEXITY');
    assert.equal(assertPasswordPolicy('Verify12345'), 'Verify12345');
  } finally {
    env.PASSWORD_REQUIRE_COMPLEXITY = original;
  }
});

// ===== 真实花名册（员工与子女同行的扁平表）=====
const ROSTER_SHEET = {
  name: 'Master',
  rows: [
    ['序号', '职工姓名', '性别', '部门', '事业计划部门', '入公司日', '子女姓名', '工号', '离职日期', '子女报销失效日'],
    ['1', '蒋文贤', '男', '总经理室', '管理', '1996-01-01', '', '5960007'],
    ['2', '王菊', '女', '管理', '管理', '2021-04-19', '李欣乐', '5210895'],
    ['3', '沈燕', '女', '退休', '管理', '2011-12-21', '', '5104863'],
    ['4', '陆晓', '女', '管理', '管理', '2023-07-01', '吴盈颖', '5230931', '', '2026-07-01'],
    ['5', '黄涵兰', '女', '退休', '管理', '2015-10-21', '黄小宝', '5000126', '', '2027-07-01']
  ]
};

test('扁平花名册：自动识别为员工+子女合并表（不再误判为子女表）', async () => {
  const sheets = await readWorkbook(await buildWorkbook([ROSTER_SHEET]));
  assert.equal(detectSheetKind('Master', sheets[0].rows), 'roster');
  const parsed = parseMasterData(sheets);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.accounts.length, 5);
  assert.equal(parsed.children.length, 3); // 仅 3 行填了子女姓名
});

test('扁平花名册：列别名（职工姓名/入公司日）与列位置正确识别', async () => {
  const sheets = await readWorkbook(await buildWorkbook([ROSTER_SHEET]));
  const parsed = parseMasterData(sheets);
  const first = parsed.accounts[0];
  assert.deepEqual(first, {
    rowNumber: 2, employeeNo: '5960007', name: '蒋文贤', gender: 'M', department: '总经理室', employeeCategory: null,
    hireDate: '1996-01-01', leaveDate: null, employmentStatus: 'ACTIVE', enabled: true,
    username: '5960007', roleCode: null, password: null
  });
  const child = parsed.children[0];
  assert.deepEqual(child, { rowNumber: 3, employeeNo: '5210895', childName: '李欣乐', gender: null, birthDate: null, disabledDate: null, enabled: true });
});

test('扁平花名册：无状态列且部门为退休时判定为退休人员并提示', async () => {
  const sheets = await readWorkbook(await buildWorkbook([ROSTER_SHEET]));
  const parsed = parseMasterData(sheets);
  const retired = parsed.accounts.filter(e => e.employmentStatus === 'RETIRED').map(e => e.employeeNo);
  assert.deepEqual(retired, ['5104863', '5000126']);
  assert.ok(parsed.warnings.some(w => w.includes('部门为“退休”')));
});

test('扁平花名册：子女报销失效日 → 停用并记录失效日', async () => {
  const sheets = await readWorkbook(await buildWorkbook([ROSTER_SHEET]));
  const parsed = parseMasterData(sheets);
  const disabled = parsed.children.find(c => c.childName === '吴盈颖');
  assert.deepEqual(disabled, { rowNumber: 5, employeeNo: '5230931', childName: '吴盈颖', gender: null, birthDate: null, disabledDate: '2026-07-01', enabled: false });
  const disabledRetireeChild = parsed.children.find(c => c.childName === '黄小宝');
  assert.equal(disabledRetireeChild.disabledDate, '2027-07-01');
  assert.equal(disabledRetireeChild.enabled, false);
});

test('扁平花名册：同一工号多行且员工信息冲突时给出错误', async () => {
  const buffer = await buildWorkbook([{
    name: 'Master',
    rows: [
      ['职工姓名', '性别', '部门', '入公司日', '子女姓名', '工号'],
      ['王菊', '女', '管理', '2021-04-19', '李欣乐', '5210895'],
      ['王菊', '女', '制造', '2021-04-19', '李欣二', '5210895'] // 部门与第 2 行不一致
    ]
  }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.ok(parsed.errors.some(e => e.message.includes('多行员工信息不一致')));
  assert.equal(parsed.accounts.length, 1); // 员工只保留一条
  assert.equal(parsed.children.length, 2); // 两名子女仍各自解析
});

test('扁平花名册：信息一致的多行（多子女）不报错', async () => {
  const buffer = await buildWorkbook([{
    name: 'Master',
    rows: [
      ['职工姓名', '性别', '部门', '入公司日', '子女姓名', '工号'],
      ['王菊', '女', '管理', '2021-04-19', '李欣乐', '5210895'],
      ['王菊', '女', '管理', '2021-04-19', '李欣二', '5210895']
    ]
  }]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.accounts.length, 1);
  assert.equal(parsed.children.length, 2);
});

test('旧账号 Sheet：用户名重复、初始密码不符合策略会被拦截', async () => {
  const buffer = await buildWorkbook([
    EMPLOYEE_SHEET,
    {
      name: '员工账号',
      rows: [
        ['用户名', '角色', '初始密码', '启用'],
        ['5000107', 'EMPLOYEE', '123', '是'],
        ['5000107', 'EMPLOYEE', '', '是']
      ]
    }
  ]);
  const parsed = parseMasterData(await readWorkbook(buffer));
  assert.ok(parsed.errors.some(e => e.message.includes('初始密码至少8位')), '弱密码应报错');
  assert.ok(parsed.errors.some(e => e.message.includes('用户名在文件中重复')), '重复用户名应报错');
  assert.equal(parsed.accounts.length, 2);
  assert.ok(parsed.accounts.every(a => a.password !== '123'), '弱密码行不应进入导入数据');
});

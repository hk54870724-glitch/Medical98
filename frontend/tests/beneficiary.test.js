import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBeneficiaryType, validateInvoiceRelation } from '../src/utils/beneficiary.js';

const employee = { id: 1, name: '张三', gender: 'M', employmentStatus: 'ACTIVE' };
const retired = { id: 2, name: '李四', gender: 'M', employmentStatus: 'RETIRED' };
const children = [
  { id: 11, childName: '张小明', enabled: true },
  { id: 12, childName: '张小红', enabled: true },
  { id: 13, childName: '张停用', enabled: false },
  { id: 14, childName: '张待停用', enabled: false, disabledDate: '2026-12-31' }
];
const year = { yearNo: 2026, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN' };

test('发票姓名关系校验：员工本人与已启用子女通过', () => {
  assert.deepEqual(validateInvoiceRelation({ employee, children, invoiceName: '张三' }), { ok: true, code: 'EMPLOYEE' });
  assert.deepEqual(validateInvoiceRelation({ employee, children, invoiceName: ' 张三 ' }), { ok: true, code: 'EMPLOYEE' });
  assert.deepEqual(validateInvoiceRelation({ employee, children, invoiceName: '张小明' }), { ok: true, code: 'CHILD' });
  assert.deepEqual(validateInvoiceRelation({ employee, children, invoiceName: '张小红' }), { ok: true, code: 'CHILD' });
});

test('发票姓名关系校验：非本人、停用子女、空姓名、未选员工均拒绝', () => {
  const notRelated = validateInvoiceRelation({ employee, children, invoiceName: '王五' });
  assert.equal(notRelated.ok, false);
  assert.equal(notRelated.code, 'BENEFICIARY_NOT_MATCHED');
  assert.match(notRelated.message, /王五/);

  const disabledChild = validateInvoiceRelation({ employee, children, invoiceName: '张停用' });
  assert.equal(disabledChild.ok, false);
  assert.equal(disabledChild.code, 'BENEFICIARY_NOT_MATCHED');

  const emptyName = validateInvoiceRelation({ employee, children, invoiceName: '  ' });
  assert.equal(emptyName.ok, false);
  assert.equal(emptyName.code, 'INVOICE_NAME_REQUIRED');

  const noEmployee = validateInvoiceRelation({ employee: null, children, invoiceName: '张三' });
  assert.equal(noEmployee.ok, false);
  assert.equal(noEmployee.code, 'NO_EMPLOYEE');
});

test('退休员工本人通过；退休员工也可按已启用子女通过关系校验（分类仍为 RETIREE）', () => {
  assert.equal(validateInvoiceRelation({ employee: retired, children, invoiceName: '李四' }).ok, true);
  assert.equal(validateInvoiceRelation({ employee: retired, children, invoiceName: '张小明' }).ok, true);
  assert.equal(validateInvoiceRelation({ employee: retired, children, invoiceName: '无关人员' }).ok, false);
});

test('beneficiaryType 与后端分类保持一致', () => {
  // 男性员工子女按 maleChildYearRule（ODD）判定：2025 奇数年可报，2026 偶数年不可报
  assert.equal(resolveBeneficiaryType({ employee, children, invoiceName: '张三', year: { yearNo: 2026, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN' } }), 'EMPLOYEE');
  assert.equal(resolveBeneficiaryType({ employee, children, invoiceName: '张小明', year }), 'CHILD_YEAR_NOT_ALLOWED');
  assert.equal(resolveBeneficiaryType({ employee, children, invoiceName: '张小明', year: { yearNo: 2025, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN' } }), 'CHILD');
  assert.equal(resolveBeneficiaryType({ employee, children, invoiceName: '张小红', year: { yearNo: 2025, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN' } }), 'CHILD');
  assert.equal(resolveBeneficiaryType({ employee, children, invoiceName: '无关', year }), null);
  assert.equal(resolveBeneficiaryType({ employee: retired, children, invoiceName: '任意姓名', year }), 'RETIREE');
  assert.equal(resolveBeneficiaryType({ employee: null, children, invoiceName: '张三', year }), null);
  const dupe = resolveBeneficiaryType({ employee, children: [{ childName: '张小明' }, { childName: '张小明' }], invoiceName: '张小明', year: { yearNo: 2025, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN' } });
  assert.equal(dupe, 'CHILD_AMBIGUOUS');
});

test('已标记停用起始日期的子女：起始日期前的发票可申请，当天及之后拒绝', () => {
  // 停用起始日期 2026-12-31：2026-12-30 可申请
  assert.deepEqual(
    validateInvoiceRelation({ employee, children, invoiceName: '张待停用', invoiceDate: '2026-12-30' }),
    { ok: true, code: 'CHILD' }
  );
  // 起始日期当天不可申请
  const sameDay = validateInvoiceRelation({ employee, children, invoiceName: '张待停用', invoiceDate: '2026-12-31' });
  assert.equal(sameDay.ok, false);
  assert.equal(sameDay.code, 'CHILD_DISABLED');
  assert.match(sameDay.message, /2026-12-31/);
  // 起始日期之后不可申请
  const after = validateInvoiceRelation({ employee, children, invoiceName: '张待停用', invoiceDate: '2027-01-05' });
  assert.equal(after.ok, false);
  assert.equal(after.code, 'CHILD_DISABLED');
  // 未提供发票日期时无法确认早于停用起始日期，拒绝创建
  const noDate = validateInvoiceRelation({ employee, children, invoiceName: '张待停用' });
  assert.equal(noDate.ok, false);
  assert.equal(noDate.code, 'CHILD_DISABLED');
  // 停用起始日期已过（历史日期）：早于起始日期的旧发票仍可申请
  const past = validateInvoiceRelation({ employee, children, invoiceName: '张待停用', invoiceDate: '2026-01-10' });
  assert.equal(past.ok, true);
});

test('子女停用起始日期解析分类：早于起始日期为 CHILD，否则为 CHILD_DISABLED', () => {
  const y2025 = { yearNo: 2025, maleChildYearRule: 'ODD', femaleChildYearRule: 'EVEN' };
  assert.equal(resolveBeneficiaryType({ employee, children, invoiceName: '张待停用', invoiceDate: '2026-12-30', year: y2025 }), 'CHILD');
  assert.equal(resolveBeneficiaryType({ employee, children, invoiceName: '张待停用', invoiceDate: '2026-12-31', year: y2025 }), 'CHILD_DISABLED');
  assert.equal(resolveBeneficiaryType({ employee, children, invoiceName: '张待停用', invoiceDate: '', year: y2025 }), 'CHILD_DISABLED');
  // 无停用起始日期的停用子女不参与匹配
  assert.equal(resolveBeneficiaryType({ employee, children, invoiceName: '张停用', invoiceDate: '2026-01-01', year: y2025 }), null);
});

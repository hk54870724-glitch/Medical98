import test from 'node:test';
import assert from 'node:assert/strict';
import { canSubmitForOthers, diffFields } from '../src/utils/business.js';
import { validateApprovalPayload, validateCreatePayload } from '../src/validators/reimbursement.validator.js';

function baseCreatePayload(extra = {}) {
  return {
    yearId: 1,
    applyDate: '2026-09-01',
    details: [{ invoiceName: '张三', invoiceNo: 'INV-1', invoiceDate: '2026-08-01', totalAmount: 300, selfPaid: 200, typeId: 1 }],
    ...extra
  };
}

test('审批角色可代任意员工提交，员工角色不可', () => {
  assert.equal(canSubmitForOthers('HR'), true);
  assert.equal(canSubmitForOthers('FINANCE'), true);
  assert.equal(canSubmitForOthers('ADMIN'), true);
  assert.equal(canSubmitForOthers('EMPLOYEE'), false);
  assert.equal(canSubmitForOthers(undefined), false);
});

test('代提交员工标识仅在审批角色下使用，且必须为正整数', () => {
  assert.equal(validateCreatePayload(baseCreatePayload()).employeeId, undefined);
  assert.equal(validateCreatePayload(baseCreatePayload({ employeeId: 12 })).employeeId, 12);
  assert.equal(validateCreatePayload(baseCreatePayload({ employeeId: '12' })).employeeId, 12);
  assert.throws(() => validateCreatePayload(baseCreatePayload({ employeeId: 0 })), (e) => e.code === 'EMPLOYEE_INVALID');
  assert.throws(() => validateCreatePayload(baseCreatePayload({ employeeId: 1.5 })), (e) => e.code === 'EMPLOYEE_INVALID');
});

test('审批修正仅允许个人自付、报销类型、报销年月，其余字段被忽略', () => {
  const payload = validateApprovalPayload({
    detailId: 5,
    selfPaid: 150.005,
    reimbursementTypeId: 2,
    applyDate: '2026-09-01',
    remark: '金额录错',
    invoiceName: '李四',
    invoiceNo: 'INV-9',
    totalAmount: 999,
    invoiceDate: '2026-01-01'
  });
  assert.deepEqual(payload, { detailId: 5, remark: '金额录错', selfPaid: 150.01, reimbursementTypeId: 2, applyDate: '2026-09-01' });
  assert.equal('invoiceName' in payload, false);
  assert.equal('invoiceNo' in payload, false);
  assert.equal('totalAmount' in payload, false);
  assert.equal('invoiceDate' in payload, false);
});

test('审批修正参数非法时返回明确错误码', () => {
  assert.throws(() => validateApprovalPayload({ detailId: 0 }), (e) => e.code === 'DETAIL_REQUIRED');
  assert.throws(() => validateApprovalPayload({ detailId: 1, selfPaid: -1 }), (e) => e.code === 'INVALID_AMOUNT');
  assert.throws(() => validateApprovalPayload({ detailId: 1, reimbursementTypeId: 0 }), (e) => e.code === 'REIMBURSEMENT_TYPE_INVALID');
  assert.throws(() => validateApprovalPayload({ detailId: 1, applyDate: '2026/09/01' }), (e) => e.code === 'INVALID_DATE');
});

test('修正留痕仅记录发生变化的字段', () => {
  const current = { selfPaid: 200, reimbursementTypeId: 1, applyDate: '2026-08-01' };
  const noChange = diffFields(current, { selfPaid: 200, reimbursementTypeId: 1, applyDate: '2026-08-01' });
  assert.deepEqual(noChange.fields, []);
  assert.deepEqual(noChange.beforeData, {});
  assert.deepEqual(noChange.afterData, {});

  const changed = diffFields(current, { selfPaid: 150, reimbursementTypeId: 2, applyDate: '2026-08-01' });
  assert.deepEqual(changed.fields, ['selfPaid', 'reimbursementTypeId']);
  assert.deepEqual(changed.beforeData, { selfPaid: 200, reimbursementTypeId: 1 });
  assert.deepEqual(changed.afterData, { selfPaid: 150, reimbursementTypeId: 2 });
});

test('修正留痕对数值与字符串做等值比较', () => {
  // 数据库 numeric 字段返回字符串，避免把未修改的金额误记为变更
  const diff = diffFields({ selfPaid: '200.00', reimbursementTypeId: '3', applyDate: '2026-08-01' }, { selfPaid: 200, reimbursementTypeId: 3, applyDate: '2026-08-01' });
  assert.deepEqual(diff.fields, []);
});

// 报销申请人身份判定与发票姓名关系校验（与后端 classify 规则保持一致：退休优先，其次职工本人，最后子女）
// 子女停用规则：停用起始日期之前（严格早于）的发票仍可申请；起始日期当天及之后不可申请。
export function trimName(value) {
  return String(value ?? '').trim();
}

export function childDisabledDateOf(child) {
  return trimName(child?.disabledDate ?? child?.disabled_date);
}

export function childYearAllowed(gender, yearNo, oddRule = 'ODD', evenRule = 'EVEN') {
  if (!Number.isFinite(Number(yearNo))) return true;
  const isOdd = Number(yearNo) % 2 === 1;
  const rule = gender === 'M' ? oddRule : evenRule;
  return rule === 'ODD' ? isOdd : !isOdd;
}

// 参与姓名匹配的子女：正常启用，或已设置停用起始日期（历史发票仍可能适用）
export function matchedChildren(children) {
  return (children || []).filter(c => c && (c.enabled !== false || Boolean(childDisabledDateOf(c))));
}

// 兼容旧导出名
export function enabledChildren(children) {
  return matchedChildren(children);
}

// 子女是否可用于某张发票：启用子女可用；已设置停用起始日期的子女仅发票日期早于该日期时可用
export function isChildUsableForInvoice(child, invoiceDate) {
  if (!child) return false;
  if (child.enabled !== false) return true;
  const disabledDate = childDisabledDateOf(child);
  const date = trimName(invoiceDate);
  if (!disabledDate || !date) return false;
  return date < disabledDate;
}

// 解析发票姓名对应的报销分类：
// EMPLOYEE / CHILD / RETIREE / CHILD_AMBIGUOUS / CHILD_YEAR_NOT_ALLOWED / CHILD_DISABLED / null
export function resolveBeneficiaryType({ employee, children, invoiceName, invoiceDate, year }) {
  if (!employee) return null;
  if (employee.employmentStatus === 'RETIRED') return 'RETIREE';
  const name = trimName(invoiceName);
  if (!name) return null;
  if (name === trimName(employee.name)) return 'EMPLOYEE';
  const matched = matchedChildren(children).filter(c => trimName(c.childName) === name);
  if (!matched.length) return null;
  if (matched.length > 1) return 'CHILD_AMBIGUOUS';
  const child = matched[0];
  if (!isChildUsableForInvoice(child, invoiceDate)) return 'CHILD_DISABLED';
  if (year) {
    const yearNo = year.yearNo ?? year.year_no;
    const oddRule = year.maleChildYearRule ?? year.male_child_year_rule;
    const evenRule = year.femaleChildYearRule ?? year.female_child_year_rule;
    if (!childYearAllowed(employee.gender, yearNo, oddRule, evenRule)) return 'CHILD_YEAR_NOT_ALLOWED';
  }
  return 'CHILD';
}

// 创建申请行前的强制关系校验：发票姓名必须是员工本人或其子女；
// 已标记停用的子女，仅停用起始日期之前的发票允许创建申请行。
export function validateInvoiceRelation({ employee, children, invoiceName, invoiceDate }) {
  if (!employee) {
    return { ok: false, code: 'NO_EMPLOYEE', message: '请先检索并选定报销员工，再解析发票' };
  }
  const name = trimName(invoiceName);
  if (!name) {
    return { ok: false, code: 'INVOICE_NAME_REQUIRED', message: '未解析出发票姓名，无法创建申请行，请手动核对发票信息' };
  }
  if (name === trimName(employee.name)) {
    return { ok: true, code: 'EMPLOYEE' };
  }
  const matched = matchedChildren(children).filter(c => trimName(c.childName) === name);
  if (!matched.length) {
    return {
      ok: false,
      code: 'BENEFICIARY_NOT_MATCHED',
      message: `发票姓名“${name}”既不是所选员工${employee.name}本人，也不是其已登记子女，不能创建申请行`
    };
  }
  const usable = matched.filter(c => isChildUsableForInvoice(c, invoiceDate));
  if (!usable.length) {
    const disabledChild = matched.find(c => childDisabledDateOf(c));
    if (disabledChild) {
      const disabledDate = childDisabledDateOf(disabledChild);
      const date = trimName(invoiceDate);
      return {
        ok: false,
        code: 'CHILD_DISABLED',
        message: date
          ? `子女“${name}”停用起始日期为${disabledDate}，仅该日期之前的发票可以申请（当前发票日期${date}）`
          : `子女“${name}”停用起始日期为${disabledDate}，请确认发票日期早于该日期后再创建申请行`
      };
    }
    return {
      ok: false,
      code: 'BENEFICIARY_NOT_MATCHED',
      message: `发票姓名“${name}”既不是所选员工${employee.name}本人，也不是其已启用子女，不能创建申请行`
    };
  }
  if (usable.length > 1) {
    return { ok: false, code: 'CHILD_AMBIGUOUS', message: `员工${employee.name}名下存在同名子女“${name}”，无法自动判定，请联系管理员核对` };
  }
  return { ok: true, code: 'CHILD' };
}

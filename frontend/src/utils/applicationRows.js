// 我的申请页：按申请单折叠展示的行数据构建
// 折叠态每行一张申请单（每页行数 = pageSize），展开态在该单下方插入发票明细行

export function buildApplicationRows(items, expandedIds = new Set()) {
  const rows = [];
  for (const it of items || []) {
    const details = it.details?.length ? it.details : [{}];
    const expanded = expandedIds.has(it.id);
    rows.push({
      key: `app-${it.id}`,
      rowType: 'application',
      applicationId: it.id,
      expanded,
      applicationNo: it.applicationNo,
      yearNo: it.yearNo,
      applyDate: it.applyDate,
      detailCount: it.details?.length || 0,
      // 单据行取后端申请单合计，与年度/报销日期小计口径一致
      totalAmount: it.totalInvoiceAmount,
      selfPaid: it.totalSelfPaid,
      reimbursementAmount: it.totalReimburseAmount,
      status: it.status
    });
    if (expanded) {
      details.forEach((d, i) => {
        rows.push({
          key: `detail-${it.id}-${i}`,
          rowType: 'detail',
          invoiceName: d.invoiceName ?? '-',
          invoiceNo: d.invoiceNo ?? '-',
          totalAmount: d.totalAmount ?? '-',
          selfPaid: d.selfPaid ?? '-',
          reimbursementAmount: d.reimbursementAmount ?? '-',
          status: d.status ?? ''
        });
      });
    }
  }
  return rows;
}

export function toggleExpandedId(expandedIds, id) {
  const next = new Set(expandedIds);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

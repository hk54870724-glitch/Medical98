// 审批待办树状清单：报销年度 → 报销日期 → 员工 → 申请单 → 发票明细
// 每一层节点都带本层（含全部下级）的条数与金额汇总；明细行为叶子节点。
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

function createGroup(key, level, label, extra = {}) {
  return {
    key,
    level,
    label,
    count: 0,
    invoiceAmount: 0,
    selfPaid: 0,
    reimbursementAmount: 0,
    leafIds: [],
    children: [],
    childrenMap: new Map(),
    ...extra
  };
}

function accumulate(node, item, detailId) {
  node.count += 1;
  node.invoiceAmount = round2(node.invoiceAmount + (Number(item.totalAmount) || 0));
  node.selfPaid = round2(node.selfPaid + (Number(item.selfPaid) || 0));
  node.reimbursementAmount = round2(node.reimbursementAmount + (Number(item.reimbursementAmount) || 0));
  node.leafIds.push(detailId);
}

function getChild(parent, key, factory) {
  let node = parent.childrenMap.get(key);
  if (!node) {
    node = factory();
    parent.childrenMap.set(key, node);
    parent.children.push(node);
  }
  return node;
}

// 清理内部临时字段并按层级排序
function finalize(group) {
  if (group.level === 'detail') return group;
  const { childrenMap, ...rest } = group;
  rest.children = group.children.map(finalize);
  switch (group.level) {
    case 'year':
      // 子节点为报销日期层
      rest.children.sort((a, b) => String(b.applyDate).localeCompare(String(a.applyDate)));
      break;
    case 'date':
      // 子节点为员工层
      rest.children.sort((a, b) => String(a.employeeNo).localeCompare(String(b.employeeNo)) || String(a.employeeName).localeCompare(String(b.employeeName)));
      break;
    case 'employee':
      // 子节点为申请单层
      rest.children.sort((a, b) => (Number(b.applicationId) || 0) - (Number(a.applicationId) || 0));
      break;
    default:
      // 子节点为发票明细行
      rest.children.sort((a, b) => (Number(b.detailId) || 0) - (Number(a.detailId) || 0));
      break;
  }
  return rest;
}

/**
 * 将待审批明细列表构建为树状结构。
 * @param {Array} items 待审批明细（字段与 /approvals/pending 返回一致）
 * @returns {Array} 年度层节点数组
 */
export function buildApprovalTree(items = []) {
  const roots = [];
  const yearMap = new Map();
  for (const raw of items || []) {
    if (!raw) continue;
    if (raw.detailId === null || raw.detailId === undefined || String(raw.detailId).trim() === '') continue;
    const detailId = Number(raw.detailId);
    if (!Number.isInteger(detailId) || detailId <= 0) continue;
    const yearNo = raw.yearNo ?? '';
    const applyDate = String(raw.applyDate || '').trim() || '未知报销日期';
    const employeeNo = String(raw.employeeNo || '').trim();
    const employeeName = String(raw.employeeName || '').trim();
    const employeeKey = employeeNo || employeeName || 'UNKNOWN';
    const applicationId = raw.applicationId ?? raw.applicationNo ?? detailId;

    let yearGroup = yearMap.get(String(yearNo));
    if (!yearGroup) {
      yearGroup = createGroup(`year-${yearNo}`, 'year', `${yearNo}年度`, { yearNo });
      yearMap.set(String(yearNo), yearGroup);
      roots.push(yearGroup);
    }
    accumulate(yearGroup, raw, detailId);

    const dateGroup = getChild(yearGroup, `date-${applyDate}`, () => createGroup(
      `date-${applyDate}`, 'date', applyDate, { applyDate }
    ));
    accumulate(dateGroup, raw, detailId);

    const department = String(raw.department || '').trim();
    const employeeLabel = department
      ? `${employeeName || employeeNo}（${employeeNo || '-'} / ${department}）`
      : `${employeeName || employeeNo}（${employeeNo || '-'}）`;
    const employeeGroup = getChild(dateGroup, `emp-${employeeKey}`, () => createGroup(
      `emp-${applyDate}-${employeeKey}`, 'employee', employeeLabel, { employeeNo, employeeName, department }
    ));
    accumulate(employeeGroup, raw, detailId);

    const applicationNo = raw.applicationNo || '';
    const applicationLabel = `申请单 ${applicationNo}`;
    const applicationGroup = getChild(employeeGroup, `app-${applicationId}`, () => createGroup(
      `app-${applicationId}`, 'application', applicationLabel, { applicationId, applicationNo, applyDate: raw.applyDate || '' }
    ));
    accumulate(applicationGroup, raw, detailId);

    const leaf = {
      key: `detail-${detailId}`,
      level: 'detail',
      detailId,
      label: raw.invoiceName || raw.invoiceNo || '发票明细',
      record: raw,
      count: 1,
      invoiceAmount: round2(raw.totalAmount),
      selfPaid: round2(raw.selfPaid),
      reimbursementAmount: round2(raw.reimbursementAmount),
      leafIds: [detailId]
    };
    applicationGroup.children.push(leaf);
  }
  // 年度层按年度倒序；明细行内部保持前端传入顺序（后端已按 detail_id 倒序）
  roots.sort((a, b) => (Number(b.yearNo) || 0) - (Number(a.yearNo) || 0));
  const finalized = roots.map(finalize);
  return finalized;
}

const LEVEL_ORDER = ['year', 'date', 'employee', 'application'];

/**
 * 收集分组节点 key。
 * @param {Array} nodes 树节点
 * @param {string|null} collapseAtLevel 在该层折叠（默认不传则收集全部，用于“展开全部”）。
 *   例如传 'employee' 时只展开年度与日期层，员工节点默认收起。
 */
export function collectGroupKeys(nodes = [], collapseAtLevel = null) {
  const limit = collapseAtLevel ? LEVEL_ORDER.indexOf(collapseAtLevel) - 1 : Number.POSITIVE_INFINITY;
  const keys = [];
  const walk = (list) => {
    for (const node of list || []) {
      if (node.level === 'detail') continue;
      const depth = LEVEL_ORDER.indexOf(node.level);
      if (depth >= 0 && depth <= limit) keys.push(node.key);
      walk(node.children);
    }
  };
  walk(nodes);
  return keys;
}

// 收集树中全部明细 ID（按树顺序，去重）
export function collectLeafIds(nodes = []) {
  const ids = [];
  const seen = new Set();
  const walk = (list) => {
    for (const node of list || []) {
      if (node.level === 'detail') {
        if (!seen.has(node.detailId)) { seen.add(node.detailId); ids.push(node.detailId); }
      } else {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

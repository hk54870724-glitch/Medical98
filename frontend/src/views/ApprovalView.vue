<template>
  <MainLayout>
    <div class="page-card approval-page">
      <header class="approval-header">
        <div>
          <h2 class="approval-title">待审批清单</h2>
          <div class="approval-subtitle">按年度 → 报销日期 → 员工 → 申请单 → 发票明细组织，员工层默认折叠</div>
        </div>
        <a-button type="text" :loading="loading" @click="load">刷新</a-button>
      </header>

      <!-- ① 筛选条件 -->
      <section class="approval-section filter-section">
        <div class="section-label">筛选条件</div>
        <div class="filter-row">
          <a-select v-model="filters.yearId" placeholder="报销年度" allow-clear style="width:150px">
            <a-option v-for="y in years" :key="y.id" :value="y.id">{{ y.yearNo }}年度</a-option>
          </a-select>
          <a-date-picker v-model="filters.applyDate" value-format="YYYY-MM-DD" placeholder="报销日期" allow-clear style="width:150px" />
          <a-input v-model="filters.employeeKeyword" allow-clear placeholder="员工工号或姓名（模糊）" style="width:220px" @keydown.enter.prevent="search" />
          <div class="filter-actions">
            <a-button @click="resetFilters">重置</a-button>
            <a-button type="primary" :loading="loading" @click="search">查询</a-button>
          </div>
        </div>
      </section>

      <!-- ② 筛选结果汇总 -->
      <section class="approval-section summary-section">
        <div class="summary-item"><span class="summary-label">筛选结果</span><span class="summary-value">{{ summary.total }} <small>条</small></span></div>
        <div class="summary-item"><span class="summary-label">发票总额</span><span class="summary-value">￥{{ money(summary.invoiceAmount) }}</span></div>
        <div class="summary-item"><span class="summary-label">个人自付合计</span><span class="summary-value">￥{{ money(summary.selfPaid) }}</span></div>
        <div class="summary-item"><span class="summary-label">报销金额合计</span><span class="summary-value">￥{{ money(summary.reimbursementAmount) }}</span></div>
      </section>
      <a-alert v-if="truncated" type="warning">
        当前筛选条件下待审批明细共 {{ summary.total }} 条，超过单次展示上限 {{ maxDetails }} 条，清单仅显示前 {{ maxDetails }} 条；上方汇总仍按全部筛选结果统计，请设置报销年度、报销日期或员工条件缩小范围后查看与批量处理。
      </a-alert>

      <!-- ③ 视图辅助 -->
      <div class="view-bar">
        <span class="section-label">清单视图</span>
        <a-button size="small" type="text" @click="expandAll">展开全部</a-button>
        <a-button size="small" type="text" @click="collapseAll">收起全部</a-button>
      </div>

      <!-- ④ 待审批清单（树状结构与列顺序不变） -->
      <a-table
        :data="tree"
        row-key="key"
        :pagination="false"
        :loading="loading"
        :expanded-keys="expandedKeys"
        :scroll="{ x: 1680 }"
        @expanded-change="onExpandedChange"
      >
        <template #columns>
          <a-table-column title="层级 / 发票姓名" :width="280">
            <template #cell="{ record }">
              <span v-if="record.level !== 'detail'" class="group-label">{{ record.label }}</span>
              <span v-else>{{ record.label }}</span>
              <a-tag v-if="record.level !== 'detail'" size="small" style="margin-left:8px">{{ record.count }} 条</a-tag>
            </template>
          </a-table-column>
          <a-table-column title="选择" :width="64" align="center">
            <template #title>
              <a-checkbox :model-value="allSelected" :indeterminate="someSelected" @change="toggleAll" />
            </template>
            <template #cell="{ record }">
              <a-checkbox :model-value="isNodeChecked(record)" :indeterminate="isNodeIndeterminate(record)" @change="toggleNode(record)" />
            </template>
          </a-table-column>
          <a-table-column title="发票日期" :width="110">
            <template #cell="{ record }">
              <template v-if="record.level === 'detail'">{{ formatDate(record.record.invoiceDate) }}</template>
            </template>
          </a-table-column>
          <a-table-column title="报销类型" :width="140">
            <template #cell="{ record }">
              <template v-if="record.level === 'detail'">{{ record.record.typeName }}</template>
            </template>
          </a-table-column>
          <a-table-column title="比例" :width="70" align="right">
            <template #cell="{ record }">
              <template v-if="record.level === 'detail'">{{ Math.round(record.record.reimbursementRate * 100) }}%</template>
            </template>
          </a-table-column>
          <a-table-column title="发票总额" :width="120" align="right">
            <template #cell="{ record }">
              <span :class="{ 'level-amount': record.level !== 'detail' }">￥{{ money(record.invoiceAmount) }}</span>
            </template>
          </a-table-column>
          <a-table-column title="个人自付" :width="120" align="right">
            <template #cell="{ record }">
              <span :class="{ 'level-amount': record.level !== 'detail' }">￥{{ money(record.selfPaid) }}</span>
            </template>
          </a-table-column>
          <a-table-column title="报销金额" :width="120" align="right">
            <template #cell="{ record }">
              <span :class="{ 'level-amount': record.level !== 'detail' }">￥{{ money(record.reimbursementAmount) }}</span>
            </template>
          </a-table-column>
          <a-table-column title="员工" :width="180">
            <template #cell="{ record }">
              <template v-if="record.level === 'detail'">{{ record.record.employeeName }}（{{ record.record.employeeNo }}）</template>
            </template>
          </a-table-column>
          <a-table-column title="申请单号" :width="150">
            <template #cell="{ record }">
              <template v-if="record.level === 'detail' || record.level === 'application'">{{ record.record?.applicationNo || record.applicationNo }}</template>
            </template>
          </a-table-column>
          <a-table-column title="报销日期" :width="110">
            <template #cell="{ record }">
              <template v-if="record.level === 'detail'">{{ formatDate(record.record.applyDate) }}</template>
            </template>
          </a-table-column>
          <a-table-column title="发票号码" :width="150">
            <template #cell="{ record }">
              <template v-if="record.level === 'detail'">{{ record.record.invoiceNo }}</template>
            </template>
          </a-table-column>
          <a-table-column title="操作" :width="200" fixed="right">
            <template #cell="{ record }">
              <template v-if="record.level === 'detail'">
                <a-button size="small" type="primary" @click="openApprove(record.record)">通过</a-button>
                <a-button size="small" status="danger" style="margin-left:6px" @click="reject(record.record)">驳回</a-button>
              </template>
              <template v-else>
                <a-button size="small" type="primary" @click="nodeBatch(record, 'approve')">本层通过</a-button>
                <a-button size="small" status="danger" style="margin-left:6px" @click="nodeBatch(record, 'reject')">本层驳回</a-button>
              </template>
            </template>
          </a-table-column>
        </template>
      </a-table>

      <!-- ⑤ 勾选后浮现的批量操作栏 -->
      <div v-if="selectedKeys.length" class="selection-bar">
        <div class="selection-summary">
          <span>已选 <b>{{ selectedKeys.length }}</b> 条</span>
          <span>发票总额 <b>￥{{ money(selectedInvoice) }}</b></span>
          <span>个人自付 <b>￥{{ money(selectedSelfPaid) }}</b></span>
          <span>报销金额 <b>￥{{ money(selectedReimbursement) }}</b></span>
        </div>
        <div class="selection-actions">
          <a-button size="small" @click="toggleAll">{{ allSelected ? '取消全选' : '全选' }}</a-button>
          <a-button size="small" type="primary" @click="selectedBatch('approve')">批量通过</a-button>
          <a-button size="small" status="danger" @click="selectedBatch('reject')">批量驳回</a-button>
        </div>
      </div>
    </div>

    <a-modal
      v-model:visible="approveVisible"
      title="审批通过（可修正数据后批准）"
      :width="660"
      :on-before-ok="submitApprove"
      @cancel="closeApprove"
    >
      <a-descriptions :column="2" size="small" bordered style="margin-bottom:12px">
        <a-descriptions-item label="申请单">{{ editing?.applicationNo }}</a-descriptions-item>
        <a-descriptions-item label="员工">{{ editing?.employeeName }}（{{ editing?.employeeNo }}）</a-descriptions-item>
        <a-descriptions-item label="发票姓名">{{ editing?.invoiceName }}</a-descriptions-item>
        <a-descriptions-item label="发票号码">{{ editing?.invoiceNo }}</a-descriptions-item>
        <a-descriptions-item label="发票日期">{{ formatDate(editing?.invoiceDate) }}</a-descriptions-item>
        <a-descriptions-item label="发票总金额">￥{{ Number(editing?.totalAmount || 0).toFixed(2) }}</a-descriptions-item>
      </a-descriptions>
      <a-form :model="form" layout="vertical">
        <a-form-item label="个人自付（可修正）">
          <a-input-number v-model="form.selfPaid" :min="0" :max="Number(editing?.totalAmount || 0)" :precision="2" style="width:100%" />
        </a-form-item>
        <a-form-item label="报销类型（可修正，报销比例随类型确定）">
          <a-select v-model="form.reimbursementTypeId" style="width:100%">
            <a-option v-for="t in availableTypes" :key="t.id" :value="t.id">{{ t.name }}（{{ Math.round(t.reimbursementRate * 100) }}%）</a-option>
          </a-select>
        </a-form-item>
        <a-form-item label="报销日期（可修正）">
          <a-date-picker v-model="form.applyDate" value-format="YYYY-MM-DD" style="width:100%" />
        </a-form-item>
        <a-form-item label="审批备注">
          <a-textarea v-model="form.remark" :auto-size="{ minRows: 2, maxRows: 4 }" placeholder="可填写修正原因等" />
        </a-form-item>
      </a-form>
      <a-alert type="info">
        修正后报销金额：￥{{ previewAmount.toFixed(2) }}（个人自付 × 报销比例 {{ Math.round(previewRate * 100) }}%）；仅发生变化的字段会留存修正记录。
      </a-alert>
    </a-modal>
  </MainLayout>
</template>
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { Message, Modal } from '@arco-design/web-vue';
import MainLayout from '../layouts/MainLayout.vue';
import { getPendingApprovals, getApprovalOptions, approveDetail, rejectDetail, batchApprove, batchReject, getCategories } from '../api/reimbursement';
import { formatDate } from '../utils/date';
import { buildApprovalTree, collectGroupKeys, collectLeafIds } from '../utils/approvalTree';

const items = ref([]);
const tree = ref([]);
const expandedKeys = ref([]);
const selectedKeys = ref([]);
const loading = ref(false);
const truncated = ref(false);
const maxDetails = ref(5000);
const years = ref([]);
const summary = reactive({ total: 0, invoiceAmount: 0, selfPaid: 0, reimbursementAmount: 0 });
const filters = reactive({ yearId: null, applyDate: '', employeeKeyword: '' });
const categories = ref([]);
const approveVisible = ref(false);
const editing = ref(null);
const form = reactive({ selfPaid: 0, reimbursementTypeId: null, applyDate: '', remark: '' });

const MAX_BATCH_ITEMS = 1000;
const money = (v) => Number(v || 0).toFixed(2);
const detailMap = computed(() => {
  const map = new Map();
  for (const item of items.value) map.set(Number(item.detailId), item);
  return map;
});
const selectedSet = computed(() => new Set(selectedKeys.value.map(Number)));
const selectedRows = computed(() => selectedKeys.value.map(id => detailMap.value.get(Number(id))).filter(Boolean));
const selectedInvoice = computed(() => selectedRows.value.reduce((s, i) => s + Number(i.totalAmount || 0), 0));
const selectedSelfPaid = computed(() => selectedRows.value.reduce((s, i) => s + Number(i.selfPaid || 0), 0));
const selectedReimbursement = computed(() => selectedRows.value.reduce((s, i) => s + Number(i.reimbursementAmount || 0), 0));
const allLeafIds = computed(() => collectLeafIds(tree.value));
const allSelected = computed(() => allLeafIds.value.length > 0 && allLeafIds.value.every(id => selectedSet.value.has(Number(id))));
const someSelected = computed(() => selectedKeys.value.length > 0 && !allSelected.value);
// 报销类型限定为该明细报销分类下的启用类型（后端同样校验分类一致）
const availableTypes = computed(() => {
  const code = editing.value?.beneficiaryType;
  return categories.value.flatMap(c => (c.code === code ? c.types.map(t => ({ ...t, categoryCode: c.code })) : []));
});
const previewRate = computed(() => availableTypes.value.find(t => t.id === form.reimbursementTypeId)?.reimbursementRate || 0);
const previewAmount = computed(() => Math.round(Number(form.selfPaid || 0) * Number(previewRate.value) * 100) / 100);

const error = e => Message.error({ content: e.message || '操作失败', duration: 5000 });
const load = async () => {
  loading.value = true;
  try {
    const r = await getPendingApprovals(buildFilterPayload());
    items.value = r.data.items || [];
    tree.value = buildApprovalTree(items.value);
    truncated.value = Boolean(r.data.truncated);
    maxDetails.value = Number(r.data.maxDetails || 5000);
    Object.assign(summary, { total: 0, invoiceAmount: 0, selfPaid: 0, reimbursementAmount: 0 }, r.data.summary || {});
    selectedKeys.value = [];
    // 默认展开年度与日期层，员工层折叠（点击员工行箭头可展开申请单与明细）
    expandedKeys.value = collectGroupKeys(tree.value, 'employee');
  } catch (e) { error(e); } finally { loading.value = false; }
};
const buildFilterPayload = () => {
  const payload = {};
  if (filters.yearId) payload.yearId = filters.yearId;
  if (filters.applyDate) payload.applyDate = filters.applyDate;
  if (String(filters.employeeKeyword || '').trim()) payload.employeeKeyword = filters.employeeKeyword.trim();
  return payload;
};
const search = () => { load(); };
const resetFilters = () => { Object.assign(filters, { yearId: null, applyDate: '', employeeKeyword: '' }); load(); };
const onExpandedChange = (keys) => { expandedKeys.value = keys; };
const expandAll = () => { expandedKeys.value = collectGroupKeys(tree.value); };
const collapseAll = () => { expandedKeys.value = []; };

/* ---------- 勾选（树节点与其下全部明细联动） ---------- */
const isNodeChecked = (node) => {
  const ids = node.leafIds || [];
  return ids.length > 0 && ids.every(id => selectedSet.value.has(Number(id)));
};
const isNodeIndeterminate = (node) => {
  const ids = node.leafIds || [];
  if (!ids.length) return false;
  const hit = ids.filter(id => selectedSet.value.has(Number(id))).length;
  return hit > 0 && hit < ids.length;
};
const toggleNode = (node) => {
  const ids = (node.leafIds || []).map(Number);
  if (!ids.length) return;
  const next = new Set(selectedSet.value);
  if (isNodeChecked(node)) ids.forEach(id => next.delete(id));
  else ids.forEach(id => next.add(id));
  selectedKeys.value = [...next];
};
const toggleAll = () => {
  selectedKeys.value = allSelected.value ? [] : allLeafIds.value.map(Number);
};

/* ---------- 批量处理 ---------- */
const reportBatch = (results = []) => {
  const failed = results.filter(x => !x.success);
  if (!failed.length) { Message.success(`批量处理完成，共处理 ${results.length} 条`); return; }
  Message.warning({ content: `共处理 ${results.length} 条，其中 ${failed.length} 条未处理成功：${failed[0].message || failed[0].code}`, duration: 6000 });
};
const submitBatch = async (itemsPayload, kind) => {
  try {
    const payload = { items: itemsPayload.map(detailId => ({ detailId })) };
    const r = kind === 'approve' ? await batchApprove(payload) : await batchReject(payload);
    reportBatch(r.data);
    await load();
    return true;
  } catch (e) { error(e); return false; }
};
// 层级节点批量通过/驳回：处理该节点下全部待审批明细
const nodeBatch = (node, kind) => {
  const ids = (node.leafIds || []).map(Number);
  if (!ids.length) { Message.warning('该层级下没有待审批明细'); return; }
  if (ids.length > MAX_BATCH_ITEMS) {
    Message.warning(`单次批量处理最多 ${MAX_BATCH_ITEMS} 条，该层级共 ${ids.length} 条，请先按年度、报销日期或员工筛选缩小范围后分层处理`);
    return;
  }
  const label = kind === 'approve' ? '通过' : '驳回';
  Modal.warning({
    title: `批量${label}：${node.label}`,
    content: `该层级共 ${node.count} 条待审批明细，发票总额 ￥${money(node.invoiceAmount)}，个人自付合计 ￥${money(node.selfPaid)}，报销金额合计 ￥${money(node.reimbursementAmount)}。确认全部${label}？`,
    hideCancel: false,
    okText: `确认${label}`,
    cancelText: '取消',
    onBeforeOk: () => submitBatch(ids, kind)
  });
};
// 已勾选行批量通过/驳回（跨层级勾选汇总）
const selectedBatch = (kind) => {
  const ids = selectedKeys.value.map(Number);
  if (!ids.length) { Message.warning('请先勾选待审批明细'); return; }
  if (ids.length > MAX_BATCH_ITEMS) { Message.warning(`单次批量处理最多 ${MAX_BATCH_ITEMS} 条，当前已选 ${ids.length} 条，请减少勾选`); return; }
  const label = kind === 'approve' ? '通过' : '驳回';
  Modal.warning({
    title: `批量${label}（已选）`,
    content: `已选 ${ids.length} 条待审批明细，发票总额 ￥${money(selectedInvoice.value)}，个人自付合计 ￥${money(selectedSelfPaid.value)}，报销金额合计 ￥${money(selectedReimbursement.value)}。确认全部${label}？`,
    hideCancel: false,
    okText: `确认${label}`,
    cancelText: '取消',
    onBeforeOk: () => submitBatch(ids, kind)
  });
};

const openApprove = (record) => {
  editing.value = record;
  Object.assign(form, { selfPaid: record.selfPaid, reimbursementTypeId: record.reimbursementTypeId, applyDate: record.applyDate, remark: '' });
  approveVisible.value = true;
};
const closeApprove = () => { approveVisible.value = false; editing.value = null; };
const submitApprove = async () => {
  if (!form.applyDate) { Message.error({ content: '请选择报销日期', duration: 5000 }); return false; }
  try {
    await approveDetail({ detailId: editing.value.detailId, selfPaid: form.selfPaid, reimbursementTypeId: form.reimbursementTypeId, applyDate: form.applyDate, remark: form.remark });
    Message.success('已通过');
    await load();
    return true;
  } catch (e) { error(e); return false; }
};
const reject = async (record) => { try { await rejectDetail({ detailId: record.detailId }); Message.success('已驳回'); await load(); } catch (e) { error(e); } };

onMounted(async () => {
  try {
    const [c, o] = await Promise.all([getCategories(), getApprovalOptions()]);
    categories.value = c.data || [];
    years.value = o.data?.years || [];
  } catch (e) { error(e); }
  await load();
});
</script>

<style scoped>
.approval-page { display: flex; flex-direction: column; gap: 16px; }
.approval-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.approval-title { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: -0.02em; color: #1d2129; }
.approval-subtitle { margin-top: 4px; font-size: 13px; color: #86909c; }
.approval-section { padding: 14px 16px; background: #f7f8fa; border-radius: 12px; }
.section-label { font-size: 12px; font-weight: 600; color: #86909c; letter-spacing: 0.02em; margin-bottom: 10px; }
.filter-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.filter-actions { margin-left: auto; display: flex; gap: 8px; }
.summary-section { display: flex; gap: 32px; flex-wrap: wrap; align-items: baseline; }
.summary-item { display: flex; flex-direction: column; gap: 2px; }
.summary-label { font-size: 12px; color: #86909c; }
.summary-value { font-size: 18px; font-weight: 600; color: #1d2129; font-variant-numeric: tabular-nums; }
.summary-value small { font-size: 12px; font-weight: 400; color: #86909c; }
.view-bar { display: flex; gap: 8px; align-items: center; }
.view-bar .section-label { margin-bottom: 0; margin-right: 4px; }
.selection-bar {
  position: sticky; bottom: 16px; z-index: 10;
  display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap;
  padding: 12px 16px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(12px);
  border: 1px solid #e5e6eb;
  border-radius: 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.08);
}
.selection-summary { display: flex; gap: 20px; flex-wrap: wrap; font-size: 13px; color: #4e5969; }
.selection-summary b { color: #1d2129; font-variant-numeric: tabular-nums; }
.selection-actions { display: flex; gap: 8px; }
.group-label { font-weight: 600; color: #1d2129; }
.level-amount { font-weight: 600; color: #1d2129; }
</style>

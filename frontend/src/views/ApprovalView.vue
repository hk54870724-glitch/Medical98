<template>
  <MainLayout>
    <div class="page-card">
      <div class="toolbar">
        <a-button @click="load">刷新</a-button>
        <a-button @click="toggleAll">{{ allSelected ? '取消全选' : '全选' }}</a-button>
        <a-button type="primary" :disabled="!selectedKeys.length" @click="batchPass">批量通过</a-button>
        <a-button status="danger" :disabled="!selectedKeys.length" @click="onBatchReject">批量驳回</a-button>
      </div>
      <a-table :data="items" row-key="detailId" v-model:selectedKeys="selectedKeys" :row-selection="{ type: 'checkbox' }" :pagination="pagination" @page-change="onPageChange" @page-size-change="onPageSizeChange">
        <template #columns>
          <a-table-column title="申请单" data-index="applicationNo" />
          <a-table-column title="员工" data-index="employeeName" />
          <a-table-column title="报销年月" data-index="applyDate" />
          <a-table-column title="发票姓名" data-index="invoiceName" />
          <a-table-column title="发票号码" data-index="invoiceNo" />
          <a-table-column title="发票日期">
            <template #cell="{ record }">{{ formatDate(record.invoiceDate) }}</template>
          </a-table-column>
          <a-table-column title="个人自付" data-index="selfPaid" />
          <a-table-column title="报销类型" data-index="typeName" />
          <a-table-column title="比例">
            <template #cell="{ record }">{{ Math.round(record.reimbursementRate * 100) }}%</template>
          </a-table-column>
          <a-table-column title="报销金额" data-index="reimbursementAmount" />
          <a-table-column title="操作">
            <template #cell="{ record }">
              <a-button size="small" type="primary" @click="openApprove(record)">通过</a-button>
              <a-button size="small" status="danger" @click="reject(record)">驳回</a-button>
            </template>
          </a-table-column>
        </template>
      </a-table>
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
        <a-form-item label="报销年月（可修正）">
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
import { Message } from '@arco-design/web-vue';
import MainLayout from '../layouts/MainLayout.vue';
import { getPendingApprovals, approveDetail, rejectDetail, batchApprove, batchReject, getCategories } from '../api/reimbursement';

const items = ref([]);
const selectedKeys = ref([]);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const categories = ref([]);
const approveVisible = ref(false);
const editing = ref(null);
const form = reactive({ selfPaid: 0, reimbursementTypeId: null, applyDate: '', remark: '' });

const allSelected = computed(() => items.value.length > 0 && selectedKeys.value.length === items.value.length);
// 报销类型限定为该明细报销分类下的启用类型（后端同样校验分类一致）
const availableTypes = computed(() => {
  const code = editing.value?.beneficiaryType;
  return categories.value.flatMap(c => (c.code === code ? c.types.map(t => ({ ...t, categoryCode: c.code })) : []));
});
const previewRate = computed(() => availableTypes.value.find(t => t.id === form.reimbursementTypeId)?.reimbursementRate || 0);
const previewAmount = computed(() => Math.round(Number(form.selfPaid || 0) * Number(previewRate.value) * 100) / 100);
// 服务端分页：分页控件绑定后端 total/current/pageSize，翻页需重新请求对应页数据
const pagination = computed(() => ({ current: page.value, pageSize: pageSize.value, total: total.value, showTotal: true, showPageSize: true, pageSizeOptions: [10, 20, 50, 100] }));

const error = e => Message.error({ content: e.message || '操作失败', duration: 5000 });
// 后端 date 列为本地零点时间，按本地时区格式化为 YYYY-MM-DD，避免直接展示 ISO 串
const formatDate = (value) => {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const load = async () => {
  const r = await getPendingApprovals({ page: page.value, pageSize: pageSize.value });
  items.value = r.data.items || [];
  total.value = r.data.total ?? 0;
  selectedKeys.value = [];
  // 审批/驳回后当前页可能已无数据，回退到上一页
  if (!items.value.length && page.value > 1) { page.value -= 1; await load(); }
};
const onPageChange = (p) => { page.value = p; load(); };
const onPageSizeChange = (s) => { pageSize.value = s; page.value = 1; load(); };
const toggleAll = () => { selectedKeys.value = allSelected.value ? [] : items.value.map(i => i.detailId); };
const reportBatch = (results = []) => {
  const failed = results.filter(x => !x.success);
  if (!failed.length) { Message.success('批量处理完成'); return; }
  Message.warning({ content: `${failed.length} 条未处理成功：${failed[0].message || failed[0].code}`, duration: 6000 });
};
const openApprove = (record) => {
  editing.value = record;
  Object.assign(form, { selfPaid: record.selfPaid, reimbursementTypeId: record.reimbursementTypeId, applyDate: record.applyDate, remark: '' });
  approveVisible.value = true;
};
const closeApprove = () => { approveVisible.value = false; editing.value = null; };
const submitApprove = async () => {
  if (!form.applyDate) { Message.error({ content: '请选择报销年月', duration: 5000 }); return false; }
  try {
    await approveDetail({ detailId: editing.value.detailId, selfPaid: form.selfPaid, reimbursementTypeId: form.reimbursementTypeId, applyDate: form.applyDate, remark: form.remark });
    Message.success('已通过');
    await load();
    return true;
  } catch (e) { error(e); return false; }
};
const reject = async (record) => { try { await rejectDetail({ detailId: record.detailId }); Message.success('已驳回'); await load(); } catch (e) { error(e); } };
const batchPass = async () => { try { const r = await batchApprove({ items: selectedKeys.value.map(k => ({ detailId: k })) }); reportBatch(r.data); await load(); } catch (e) { error(e); } };
const onBatchReject = async () => { try { const r = await batchReject({ items: selectedKeys.value.map(k => ({ detailId: k })) }); reportBatch(r.data); await load(); } catch (e) { error(e); } };

onMounted(async () => {
  try { const r = await getCategories(); categories.value = r.data || []; } catch (e) { error(e); }
  await load();
});
</script>

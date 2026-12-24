<template>
  <MainLayout>
    <div class="page-card">
      <div class="toolbar">
        <h3 style="margin:0 8px 0 0">审批记录</h3>
        <a-select v-model="filters.yearId" placeholder="年度" allow-clear style="width:120px">
          <a-option v-for="y in years" :key="y.id" :value="y.id">{{ y.year_no }} 年</a-option>
        </a-select>
        <a-input v-model="filters.importBatchNo" placeholder="导入批次号" allow-clear style="width:210px" />
        <a-input v-model="filters.operatorUsername" placeholder="审批人用户名" allow-clear style="width:150px" />
        <a-input v-model="filters.applicationNo" placeholder="申请单号" allow-clear style="width:150px" />
        <a-input v-model="filters.employeeNo" placeholder="员工工号" allow-clear style="width:120px" />
        <a-button type="primary" :loading="loading" @click="search">查询</a-button>
        <a-button @click="reset">重置</a-button>
      </div>

      <div class="stat-row" style="margin-bottom:12px">
        <div class="stat-box">
          <div class="stat-label">审批记录</div>
          <div class="stat-value">{{ summary.approvals }}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">涉及申请单</div>
          <div class="stat-value">{{ summary.applications }}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">涉及明细</div>
          <div class="stat-value">{{ summary.details }}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">报销金额合计</div>
          <div class="stat-value">{{ money(summary.reimbAmount) }}</div>
        </div>
      </div>

      <a-table :data="items" :loading="loading" :pagination="false" row-key="id" :scroll="{ x: 1640 }">
        <template #columns>
          <a-table-column title="申请单号" data-index="applicationNo" :width="140" />
          <a-table-column title="年度" data-index="yearNo" :width="70" />
          <a-table-column title="员工" :width="150">
            <template #cell="{ record }">{{ record.employeeNo }} {{ record.employeeName }}</template>
          </a-table-column>
          <a-table-column title="发票姓名" data-index="invoiceName" :width="100" />
          <a-table-column title="发票号码" data-index="invoiceNo" :width="130" />
          <a-table-column title="发票日期" :width="110">
            <template #cell="{ record }">{{ formatDate(record.invoiceDate) }}</template>
          </a-table-column>
          <a-table-column title="报销日期" :width="110">
            <template #cell="{ record }">{{ formatDate(record.applyDate) }}</template>
          </a-table-column>
          <a-table-column title="个人自付" :width="100">
            <template #cell="{ record }">{{ money(record.selfPaid) }}</template>
          </a-table-column>
          <a-table-column title="比例" :width="70">
            <template #cell="{ record }">{{ rate(record.reimbursementRate) }}</template>
          </a-table-column>
          <a-table-column title="报销金额" :width="100">
            <template #cell="{ record }">{{ money(record.reimbursementAmount) }}</template>
          </a-table-column>
          <a-table-column title="审批动作" :width="90">
            <template #cell="{ record }">
              <a-tag :color="actionColor(record.action)">{{ actionLabel(record.action) }}</a-tag>
            </template>
          </a-table-column>
          <a-table-column title="审批人" data-index="operatorUsername" :width="120" />
          <a-table-column title="审批时间" :width="165">
            <template #cell="{ record }">{{ formatDateTime(record.createdAt) }}</template>
          </a-table-column>
          <a-table-column title="备注" data-index="remark" :width="260" ellipsis tooltip />
        </template>
      </a-table>

      <div style="display:flex;justify-content:flex-end;margin-top:12px">
        <a-pagination :current="page" :page-size="pageSize" :total="total" show-total @change="onPageChange" />
      </div>
    </div>
  </MainLayout>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { Message } from '@arco-design/web-vue';
import MainLayout from '../layouts/MainLayout.vue';
import { getApprovalHistory } from '../api/reimbursement';
import { adminYears } from '../api/admin';
import { formatDate, formatDateTime } from '../utils/date';

const DEFAULT_BATCH = 'MIG-20261223-A2026';
const DEFAULT_OPERATOR = 'mig_approver';
const DEFAULT_YEAR_NO = 2026;

const years = ref([]);
const items = ref([]);
const loading = ref(false);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const summary = reactive({ approvals: 0, applications: 0, details: 0, reimbAmount: 0 });
const filters = reactive({
  yearId: undefined,
  importBatchNo: DEFAULT_BATCH,
  operatorUsername: DEFAULT_OPERATOR,
  applicationNo: '',
  employeeNo: ''
});

const error = e => Message.error({ content: e.message || '查询失败', duration: 5000 });
const money = v => Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rate = v => `${Math.round(Number(v || 0) * 100)}%`;
const actionLabel = v => ({ APPROVE: '通过', REJECT: '驳回', EDIT: '修改' })[v] || v || '-';
const actionColor = v => ({ APPROVE: 'green', REJECT: 'red', EDIT: 'orange' })[v] || 'gray';
const defaultYearId = () => {
  const y = years.value.find(x => Number(x.year_no) === DEFAULT_YEAR_NO);
  return y ? y.id : undefined;
};

const load = async () => {
  loading.value = true;
  try {
    const params = { page: page.value, pageSize: pageSize.value };
    for (const key of ['yearId', 'importBatchNo', 'operatorUsername', 'applicationNo', 'employeeNo']) {
      const v = filters[key];
      if (v === undefined || v === null) continue;
      const s = typeof v === 'string' ? v.trim() : v;
      if (s === '') continue;
      params[key] = s;
    }
    const r = await getApprovalHistory(params);
    const data = r.data || {};
    items.value = data.items || [];
    page.value = data.page || 1;
    total.value = data.total || 0;
    Object.assign(summary, {
      approvals: data.summary?.approvals || 0,
      applications: data.summary?.applications || 0,
      details: data.summary?.details || 0,
      reimbAmount: data.summary?.reimbAmount || 0
    });
  } catch (e) {
    error(e);
  } finally {
    loading.value = false;
  }
};

const search = () => { page.value = 1; load(); };
const onPageChange = p => { page.value = p; load(); };
const reset = () => {
  filters.yearId = defaultYearId();
  filters.importBatchNo = DEFAULT_BATCH;
  filters.operatorUsername = DEFAULT_OPERATOR;
  filters.applicationNo = '';
  filters.employeeNo = '';
  page.value = 1;
  load();
};

onMounted(async () => {
  try {
    const r = await adminYears();
    years.value = r.data || [];
  } catch (e) {
    error(e);
  }
  filters.yearId = defaultYearId();
  load();
});
</script>

<style scoped>
.stat-box { background: #f7f8fa; border-radius: 8px; padding: 12px 14px; }
.stat-label { font-size: 12px; color: #86909c; }
.stat-value { font-size: 20px; font-weight: 600; margin-top: 4px; }
</style>

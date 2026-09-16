<template>
  <MainLayout>
    <div class="page-card">
      <h3>我的报销申请</h3>
      <a-table :data="rows" :span-method="spanMethod">
        <template #columns>
          <a-table-column title="申请单号" data-index="applicationNo"/>
          <a-table-column title="年度" data-index="yearNo"/>
          <a-table-column title="报销月">
            <template #cell="{ record }">{{ formatYearMonth(record.applyDate) }}</template>
          </a-table-column>
          <a-table-column title="发票姓名" data-index="invoiceName"/>
          <a-table-column title="发票号码" data-index="invoiceNo"/>
          <a-table-column title="个人现金支付" data-index="totalAmount"/>
          <a-table-column title="个人自付" data-index="selfPaid"/>
          <a-table-column title="报销金额" data-index="reimbursementAmount"/>
          <a-table-column title="状态">
            <template #cell="{ record }">{{ statusText(record.status) }}</template>
          </a-table-column>
        </template>
      </a-table>
      <div style="margin-top:12px;display:flex;justify-content:flex-end">
        <a-pagination :current="page" :page-size="pageSize" :total="total" show-total show-page-size :page-size-options="[10,20,50,100]" @change="onPageChange" @page-size-change="onPageSizeChange"/>
      </div>
      <div v-if="yearTotals.length" style="margin-top:12px;padding:12px 16px;background:#f7f8fa;border-radius:4px;font-size:13px">
        <div style="font-weight:600;margin-bottom:6px">按年度小计</div>
        <div v-for="t in yearTotals" :key="t.yearNo" style="margin-bottom:4px">{{ t.yearNo }}年度：共 {{ t.count }} 单，小计 ￥{{ t.amount.toFixed(2) }}</div>
      </div>
    </div>
  </MainLayout>
</template>
<script setup>
import { onMounted, ref } from 'vue';
import MainLayout from '../layouts/MainLayout.vue';
import { getMyApplications } from '../api/reimbursement';

const rows = ref([]);
const yearTotals = ref([]);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);

const statusText = (s) => ['待审批', '已通过', '已驳回'][s] ?? '-';

// 后端返回 date 类型为 UTC ISO 字符串（如 2026-09-19T16:00:00.000Z），按本地时区格式化为 年份月
const formatYearMonth = (iso) => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}年${String(d.getMonth() + 1).padStart(2, '0')}月`;
};

// 申请单号、年度、报销月三列按明细行数合并
const spanMethod = ({ rowIndex, columnIndex }) => {
  const row = rows.value[rowIndex];
  if (!row) return { rowspan: 1, colspan: 1 };
  if (columnIndex <= 2) {
    if (row.isFirst) return { rowspan: row.groupRowSpan, colspan: 1 };
    return { rowspan: 0, colspan: 0 };
  }
  return { rowspan: 1, colspan: 1 };
};

// 服务端分页：按申请单分页，翻页需重新请求对应页数据（yearTotals 由后端按全量返回，不受分页影响）
const load = async () => {
  const r = await getMyApplications({ page: page.value, pageSize: pageSize.value });
  const items = r.data.items || [];
  yearTotals.value = r.data.yearTotals || [];
  total.value = r.data.total ?? items.length;
  const arr = [];
  for (const it of items) {
    const details = it.details && it.details.length ? it.details : [{}];
    details.forEach((d, i) => {
      arr.push({
        applicationNo: it.applicationNo,
        yearNo: it.yearNo,
        applyDate: it.applyDate,
        groupRowSpan: details.length,
        isFirst: i === 0,
        invoiceName: d.invoiceName ?? '-',
        invoiceNo: d.invoiceNo ?? '-',
        totalAmount: d.totalAmount ?? '-',
        selfPaid: d.selfPaid ?? '-',
        reimbursementAmount: d.reimbursementAmount ?? '-',
        status: d.status ?? ''
      });
    });
  }
  rows.value = arr;
};
const onPageChange = (p) => { page.value = p; load(); };
const onPageSizeChange = (s) => { pageSize.value = s; page.value = 1; load(); };

onMounted(load);
</script>

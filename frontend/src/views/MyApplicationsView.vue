<template>
  <MainLayout>
    <div class="page-card">
      <h3>我的报销申请</h3>
      <a-alert type="info" style="margin-bottom:12px">每页按申请单条数显示（当前页 {{ items.length }} 张申请单 / {{ detailTotal }} 条发票明细），默认全部折叠；点击申请单号前的 ▸ / ▾ 可展开或收起该单的发票明细。单据行金额与下方年度、报销日期小计口径一致。</a-alert>
      <a-table :data="rows" :pagination="false" row-key="key">
        <template #columns>
          <a-table-column title="申请单号" :width="280">
            <template #cell="{ record }">
              <template v-if="record.rowType === 'application'">
                <a-button type="text" size="mini" @click="toggleExpand(record.applicationId)">{{ record.expanded ? '▾' : '▸' }}</a-button>
                <span style="margin-left:4px">{{ record.applicationNo }}</span>
                <a-tag size="small" color="arcoblue" style="margin-left:6px">{{ record.detailCount }} 张</a-tag>
              </template>
              <span v-else style="padding-left:28px;color:#86909c">↳ 发票明细</span>
            </template>
          </a-table-column>
          <a-table-column title="年度">
            <template #cell="{ record }">{{ record.rowType === 'application' ? record.yearNo : '' }}</template>
          </a-table-column>
          <a-table-column title="报销日期">
            <template #cell="{ record }">{{ record.rowType === 'application' ? formatDate(record.applyDate) : '' }}</template>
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
      <div v-if="dateTotals.length" style="margin-top:12px;padding:12px 16px;background:#f7f8fa;border-radius:4px;font-size:13px">
        <div style="font-weight:600;margin-bottom:6px">按报销日期小计</div>
        <div v-for="t in dateTotals" :key="t.applyDate" style="margin-bottom:4px">{{ formatDate(t.applyDate) }}：共 {{ t.count }} 单，小计 ￥{{ t.amount.toFixed(2) }}</div>
      </div>
    </div>
  </MainLayout>
</template>
<script setup>
import { computed, onMounted, ref } from 'vue';
import MainLayout from '../layouts/MainLayout.vue';
import { getMyApplications } from '../api/reimbursement';
import { formatDate } from '../utils/date';
import { buildApplicationRows, toggleExpandedId } from '../utils/applicationRows';

const items = ref([]);
const rows = ref([]);
const expandedIds = ref(new Set());
const yearTotals = ref([]);
const dateTotals = ref([]);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const detailTotal = computed(() => items.value.reduce((s, it) => s + (it.details?.length || 0), 0));

const statusText = (s) => ['待审批', '已通过', '已驳回'][s] ?? '-';

// 按申请单折叠展示：默认折叠，折叠态每页正好显示 pageSize 行（每行一张申请单）；
// 展开时在单据行下方插入该单的发票明细行，避免整单明细跨页撕裂。
const buildRows = () => { rows.value = buildApplicationRows(items.value, expandedIds.value); };
const toggleExpand = (id) => { expandedIds.value = toggleExpandedId(expandedIds.value, id); buildRows(); };

// 服务端按申请单分页；yearTotals / dateTotals 由后端按全量返回，不受分页影响
const load = async () => {
  const r = await getMyApplications({ page: page.value, pageSize: pageSize.value });
  items.value = r.data.items || [];
  yearTotals.value = r.data.yearTotals || [];
  dateTotals.value = r.data.dateTotals || [];
  total.value = r.data.total ?? items.value.length;
  buildRows();
};
const onPageChange = (p) => { page.value = p; load(); };
const onPageSizeChange = (s) => { pageSize.value = s; page.value = 1; load(); };

onMounted(load);
</script>

<template>
  <MainLayout>
    <div class="page-card">
      <div class="toolbar" style="flex-wrap:wrap">
        <h3 style="margin:0 8px 0 0">账号管理</h3>
        <a-input v-model="filters.keyword" placeholder="用户名 / 工号 / 姓名" allow-clear style="width:220px" @press-enter="search" />
        <a-select v-model="filters.roleCode" placeholder="角色" allow-clear style="width:120px">
          <a-option value="EMPLOYEE">员工</a-option>
          <a-option value="HR">HR</a-option>
          <a-option value="FINANCE">财务</a-option>
          <a-option value="ADMIN">管理员</a-option>
        </a-select>
        <a-select v-model="filters.enabled" placeholder="账号状态" allow-clear style="width:120px">
          <a-option value="true">启用</a-option>
          <a-option value="false">停用</a-option>
        </a-select>
        <a-select v-model="filters.employeeStatus" placeholder="员工状态" allow-clear style="width:120px">
          <a-option value="ACTIVE">在职</a-option>
          <a-option value="RESIGNED">离职</a-option>
          <a-option value="RETIRED">退休</a-option>
        </a-select>
        <a-button type="primary" @click="search">查询</a-button>
        <a-button @click="resetFilters">重置</a-button>
        <a-button type="primary" @click="openCreate">新增账号</a-button>
      </div>
      <div class="form-help" style="margin:0 0 10px">账号仅归属在职且启用的员工；退休、离职或已停用的员工不能绑定账号，其已有账号无法启用。</div>
      <a-table :data="items" :loading="loading" :pagination="pagination" row-key="id" @page-change="onPageChange" @page-size-change="onPageSizeChange">
        <template #columns>
          <a-table-column title="用户名" data-index="username" />
          <a-table-column title="角色">
            <template #cell="{ record }">{{ roleLabel(record.role_code) }}</template>
          </a-table-column>
          <a-table-column title="绑定员工">
            <template #cell="{ record }">{{ employeeLabel(record) }}</template>
          </a-table-column>
          <a-table-column title="员工状态">
            <template #cell="{ record }">{{ record.employment_status ? statusLabel(record.employment_status) : '-' }}</template>
          </a-table-column>
          <a-table-column title="账号状态">
            <template #cell="{ record }">{{ record.enabled ? '启用' : '停用' }}</template>
          </a-table-column>
          <a-table-column title="首次改密">
            <template #cell="{ record }">{{ record.must_change_password ? '是' : '否' }}</template>
          </a-table-column>
          <a-table-column title="最近登录">
            <template #cell="{ record }">{{ formatDateTime(record.last_login_at) }}</template>
          </a-table-column>
          <a-table-column title="操作">
            <template #cell="{ record }">
              <a-button size="small" @click="openEdit(record)">编辑</a-button>
              <a-button size="small" @click="reset(record)">重置密码</a-button>
              <a-button size="small" :status="record.enabled ? 'danger' : 'success'" :disabled="!record.enabled && !canEnable(record)" @click="toggle(record)">{{ record.enabled ? '停用' : '启用' }}</a-button>
            </template>
          </a-table-column>
        </template>
      </a-table>
      <a-modal v-model:visible="visible" title="账号" @ok="save">
        <a-form :model="form">
          <a-form-item label="用户名"><a-input v-model="form.username" :disabled="!!form.id" /></a-form-item>
          <a-form-item label="角色">
            <a-select v-model="form.roleCode" @change="roleChanged">
              <a-option value="EMPLOYEE">员工</a-option>
              <a-option value="HR">HR</a-option>
              <a-option value="FINANCE">财务</a-option>
              <a-option value="ADMIN">管理员</a-option>
            </a-select>
          </a-form-item>
          <a-form-item v-if="form.roleCode === 'EMPLOYEE'" label="绑定员工">
            <a-select v-model="form.employeeId" allow-search placeholder="工号 / 姓名（仅在职且启用员工）">
              <a-option v-for="e in employeeOptions" :key="e.id" :value="e.id">{{ e.employee_no }} - {{ e.name }}</a-option>
            </a-select>
          </a-form-item>
          <a-form-item v-else label="员工绑定"><a-input value="非员工角色无需绑定" disabled /></a-form-item>
          <a-form-item v-if="!form.id" label="初始密码">
            <a-input-password v-model="form.password" :placeholder="pwdPlaceholder" />
            <div class="form-help">{{ pwdHint }}</div>
          </a-form-item>
        </a-form>
      </a-modal>
    </div>
  </MainLayout>
</template>
<script setup>
import { ref, computed, onMounted, reactive } from 'vue';
import { Message } from '@arco-design/web-vue';
import MainLayout from '../layouts/MainLayout.vue';
import { users, createUser, updateUser, resetPassword, enableUser, disableUser, employees } from '../api/admin';
import { getPasswordPolicy } from '../api/auth';
import { formatDateTime } from '../utils/date';

const items = ref([]);
const employeeOptions = ref([]);
const visible = ref(false);
const loading = ref(false);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const filters = reactive({ keyword: '', roleCode: undefined, enabled: undefined, employeeStatus: undefined });
const form = reactive({ id: null, username: '', roleCode: 'EMPLOYEE', employeeId: null, password: '' });

const error = e => Message.error({ content: e.message || '操作失败', duration: 5000 });
const roleLabel = v => ({ EMPLOYEE: '员工', HR: 'HR', FINANCE: '财务', ADMIN: '管理员' })[v] || v || '-';
const statusLabel = v => ({ ACTIVE: '在职', RESIGNED: '离职', RETIRED: '退休' })[v] || v || '-';
const employeeLabel = r => (r.employee_no ? `${r.employee_no} - ${r.employee_name || ''}` : (r.employee_id ? `员工ID ${r.employee_id}` : '未绑定'));
// 仅在绑定员工为“在职且启用”时允许重新启用 EMPLOYEE 账号
const canEnable = r => r.role_code !== 'EMPLOYEE' || (r.employment_status === 'ACTIVE' && r.employee_enabled === true);

const pagination = computed(() => ({ current: page.value, pageSize: pageSize.value, total: total.value, showTotal: true, showPageSize: true, pageSizeOptions: [10, 20, 50, 100] }));

const policy = ref({ minLength: 8, requireComplexity: false });
const pwdHint = computed(() => (policy.value.requireComplexity ? `密码至少${policy.value.minLength}位，必须同时包含大写字母、小写字母和数字` : `密码至少${policy.value.minLength}位`));
const pwdPlaceholder = computed(() => (policy.value.requireComplexity ? `至少${policy.value.minLength}位，含大写、小写、数字` : `至少${policy.value.minLength}位`));
const validatePwd = pwd => {
  if (pwd.length < policy.value.minLength) throw new Error(`密码至少${policy.value.minLength}位`);
  if (policy.value.requireComplexity && (!/[A-Z]/.test(pwd) || !/[a-z]/.test(pwd) || !/\d/.test(pwd))) throw new Error('密码必须同时包含大写字母、小写字母和数字');
};
const loadPolicy = async () => {
  try {
    const r = await getPasswordPolicy();
    if (r.data) policy.value = { minLength: r.data.minLength ?? 8, requireComplexity: !!r.data.requireComplexity };
  } catch { /* 使用默认策略 */ }
};

const queryParams = () => {
  const params = {};
  if (filters.keyword && filters.keyword.trim()) params.keyword = filters.keyword.trim();
  if (filters.roleCode) params.roleCode = filters.roleCode;
  if (filters.enabled !== undefined && filters.enabled !== null && filters.enabled !== '') params.enabled = filters.enabled;
  if (filters.employeeStatus) params.employeeStatus = filters.employeeStatus;
  return params;
};

const load = async () => {
  loading.value = true;
  try {
    const [u, e] = await Promise.all([
      users({ ...queryParams(), page: page.value, pageSize: pageSize.value }),
      employees({ page: 1, pageSize: 1000, activeOnly: true })
    ]);
    items.value = u.data.items || [];
    total.value = u.data.total ?? 0;
    employeeOptions.value = e.data.items || [];
  } catch (err) {
    error(err);
  } finally {
    loading.value = false;
  }
};
const search = () => { page.value = 1; load(); };
const resetFilters = () => {
  Object.assign(filters, { keyword: '', roleCode: undefined, enabled: undefined, employeeStatus: undefined });
  search();
};
const onPageChange = p => { page.value = p; load(); };
const onPageSizeChange = s => { pageSize.value = s; page.value = 1; load(); };

const openCreate = () => {
  Object.assign(form, { id: null, username: '', roleCode: 'EMPLOYEE', employeeId: null, password: '' });
  visible.value = true;
};
const openEdit = r => {
  Object.assign(form, { id: r.id, username: r.username, roleCode: r.role_code, employeeId: r.employee_id, password: '' });
  visible.value = true;
};
const roleChanged = () => { if (form.roleCode !== 'EMPLOYEE') form.employeeId = null; };

const save = async () => {
  try {
    if (!form.username.trim()) throw new Error('用户名不能为空');
    if (form.roleCode === 'EMPLOYEE' && !form.employeeId) throw new Error('员工角色必须绑定在职且启用的员工，请选择员工');
    if (!form.id) {
      if (!form.password) throw new Error('初始密码不能为空');
      validatePwd(form.password);
    }
    if (form.id) await updateUser(form.id, { roleCode: form.roleCode, employeeId: form.employeeId });
    else await createUser({ username: form.username.trim(), roleCode: form.roleCode, employeeId: form.employeeId, password: form.password });
    visible.value = false;
    Message.success('账号已保存');
    load();
  } catch (e) {
    error(e);
  }
};
const reset = async r => {
  const pwd = window.prompt(`请输入新密码（${pwdHint.value}）`);
  if (!pwd) return;
  try {
    validatePwd(pwd);
    await resetPassword(r.id, { password: pwd });
    Message.success('密码已重置');
  } catch (e) {
    error(e);
  }
};
const toggle = async r => {
  try {
    if (r.enabled) await disableUser(r.id);
    else await enableUser(r.id);
    load();
  } catch (e) {
    error(e);
  }
};

onMounted(() => { load(); loadPolicy(); });
</script>
<style scoped>
.form-help { font-size: 12px; color: #86909c; margin-top: 4px; }
</style>

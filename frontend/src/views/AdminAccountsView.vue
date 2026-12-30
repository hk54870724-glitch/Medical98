<template>
  <MainLayout>
    <div class="page-card">
      <div class="toolbar" style="flex-wrap:wrap">
        <h3 style="margin:0 8px 0 0">员工账号管理</h3>
        <a-input v-model="filters.keyword" placeholder="工号/姓名/用户名/部门" allow-clear style="width:220px" @press-enter="search" />
        <a-select v-model="filters.roleCode" placeholder="角色" allow-clear style="width:120px">
          <a-option value="EMPLOYEE">员工</a-option>
          <a-option value="HR">HR</a-option>
          <a-option value="FINANCE">财务</a-option>
          <a-option value="ADMIN">管理员</a-option>
        </a-select>
        <a-select v-model="filters.employmentStatus" placeholder="员工状态" allow-clear style="width:120px">
          <a-option value="ACTIVE">在职</a-option>
          <a-option value="RESIGNED">离职</a-option>
          <a-option value="RETIRED">退休</a-option>
        </a-select>
        <a-select v-model="filters.enabled" placeholder="账号状态" allow-clear style="width:120px">
          <a-option value="true">启用</a-option>
          <a-option value="false">停用</a-option>
        </a-select>
        <a-button type="primary" @click="search">查询</a-button>
        <a-button @click="resetFilters">重置</a-button>
        <a-button type="primary" @click="openCreate">新增账号</a-button>
        <a-upload :auto-upload="false" :show-file-list="false" accept=".csv" @before-upload="onFile"><a-button>导入员工CSV</a-button></a-upload>
        <a-button :loading="exporting" @click="exportMaster">导出主数据(Excel)</a-button>
      </div>
      <div class="form-help" style="margin:0 0 10px">
        账号与员工信息一体化管理：每个人员一条记录，同时维护登录账号、员工资料与子女信息。停用账号将同步停用员工信息（在职→离职）及启用中的子女；管理角色可本人申请并代其他员工申请；所有员工（含退休/离职/停用）均保留账号。
      </div>
      <a-table :data="items" :loading="loading" :pagination="pagination" row-key="id" @page-change="onPageChange" @page-size-change="onPageSizeChange">
        <template #columns>
          <a-table-column title="工号" data-index="employee_no" />
          <a-table-column title="姓名" data-index="name" />
          <a-table-column title="部门" data-index="department" />
          <a-table-column title="员工属性">
            <template #cell="{ record }">{{ categoryLabel(record.employee_category) }}</template>
          </a-table-column>
          <a-table-column title="员工状态">
            <template #cell="{ record }">{{ statusLabel(record.employment_status) }}</template>
          </a-table-column>
          <a-table-column title="用户名" data-index="username" />
          <a-table-column title="角色">
            <template #cell="{ record }">{{ roleLabel(record.role_code) }}</template>
          </a-table-column>
          <a-table-column title="账号状态">
            <template #cell="{ record }">{{ record.enabled ? '启用' : '停用' }}</template>
          </a-table-column>
          <a-table-column title="子女数" data-index="child_count" />
          <a-table-column title="最近登录">
            <template #cell="{ record }">{{ formatDateTime(record.last_login_at) }}</template>
          </a-table-column>
          <a-table-column title="操作">
            <template #cell="{ record }">
              <a-button size="small" @click="openEdit(record)">编辑</a-button>
              <a-button size="small" @click="reset(record)">重置密码</a-button>
              <a-popconfirm v-if="record.enabled" content="确认停用该账号？将同步停用员工信息及子女" @ok="toggle(record)">
                <a-button size="small" status="danger">停用</a-button>
              </a-popconfirm>
              <a-button v-else size="small" status="success" @click="toggle(record)">启用</a-button>
            </template>
          </a-table-column>
        </template>
      </a-table>

      <a-modal v-model:visible="visible" :title="form.id ? '编辑员工账号' : '新增员工账号'" :width="820" :ok-loading="saving" @ok="save">
        <a-form :model="form">
          <div class="section-title">账号信息</div>
          <div class="form-grid">
            <a-form-item label="用户名" help="留空默认与工号一致；登录使用此用户名">
              <a-input v-model="form.username" :placeholder="form.employeeNo || '留空默认同工号'" allow-clear />
            </a-form-item>
            <a-form-item label="角色">
              <a-select v-model="form.roleCode">
                <a-option value="EMPLOYEE">员工</a-option>
                <a-option value="HR">HR（可本人申请并可代他人申请）</a-option>
                <a-option value="FINANCE">财务（可本人申请并可代他人申请）</a-option>
                <a-option value="ADMIN">管理员（可本人申请并可代他人申请）</a-option>
              </a-select>
            </a-form-item>
            <a-form-item v-if="!form.id" label="初始密码" required>
              <a-input-password v-model="form.password" :placeholder="pwdPlaceholder" />
              <div class="form-help">{{ pwdHint }}；首次登录强制改密</div>
            </a-form-item>
            <a-form-item label="账号/员工状态">
              <a-switch v-model="form.enabled" checked-text="启用" unchecked-text="停用" />
              <span class="form-help" style="margin-left:8px">停用将同步停用员工信息及子女</span>
            </a-form-item>
          </div>

          <div class="section-title">员工信息</div>
          <div class="form-grid">
            <a-form-item label="工号" required><a-input v-model="form.employeeNo" /></a-form-item>
            <a-form-item label="姓名" required><a-input v-model="form.name" /></a-form-item>
            <a-form-item label="性别" required>
              <a-select v-model="form.gender"><a-option value="M">男</a-option><a-option value="F">女</a-option></a-select>
            </a-form-item>
            <a-form-item label="部门"><a-input v-model="form.department" /></a-form-item>
            <a-form-item label="员工属性">
              <a-select v-model="form.employeeCategory">
                <a-option value="MANAGEMENT">管理</a-option>
                <a-option value="DIRECT">直接员工</a-option>
                <a-option value="INDIRECT">间接员工</a-option>
              </a-select>
            </a-form-item>
            <a-form-item label="员工状态">
              <a-select v-model="form.employmentStatus">
                <a-option value="ACTIVE">在职</a-option>
                <a-option value="RESIGNED">离职</a-option>
                <a-option value="RETIRED">退休</a-option>
              </a-select>
            </a-form-item>
            <a-form-item label="入职日期" required><a-date-picker v-model="form.hireDate" value-format="YYYY-MM-DD" style="width:100%" /></a-form-item>
            <a-form-item label="离职日期"><a-date-picker v-model="form.leaveDate" value-format="YYYY-MM-DD" style="width:100%" /></a-form-item>
          </div>

          <div class="section-title">
            子女信息
            <a-button size="mini" type="outline" style="margin-left:8px" @click="addChildRow">添加子女</a-button>
            <span class="form-help" style="margin-left:8px">停用需填写停用起始日期，该日期之前的发票仍可申请，自该日起（含当天）不可申请</span>
          </div>
          <div v-if="!form.children.length" class="form-help" style="margin-bottom:8px">暂无子女信息</div>
          <div v-for="(c, idx) in form.children" :key="c.key" class="child-row">
            <a-input v-model="c.childName" placeholder="子女姓名" style="width:150px" />
            <a-select v-model="c.gender" style="width:90px">
              <a-option value="M">男</a-option>
              <a-option value="F">女</a-option>
            </a-select>
            <a-date-picker v-model="c.birthDate" value-format="YYYY-MM-DD" placeholder="出生日期" style="width:150px" />
            <a-checkbox v-model="c.disabled" @change="(v) => onChildDisabledChange(c, v)">停用</a-checkbox>
            <a-date-picker v-if="c.disabled" v-model="c.disabledDate" value-format="YYYY-MM-DD" placeholder="停用起始日期" style="width:160px" />
            <a-button v-if="!c.id" size="mini" status="danger" type="text" @click="removeChildRow(idx)">移除</a-button>
          </div>
        </a-form>
      </a-modal>
    </div>
  </MainLayout>
</template>
<script setup>
import { ref, computed, onMounted, reactive } from 'vue';
import { Message } from '@arco-design/web-vue';
import MainLayout from '../layouts/MainLayout.vue';
import {
  accounts, account, createAccount, updateAccount, resetAccountPassword,
  enableAccount, disableAccount, importAccounts, exportMasterData
} from '../api/admin';
import { getPasswordPolicy } from '../api/auth';
import { formatDate, formatDateTime } from '../utils/date';

const items = ref([]);
const visible = ref(false);
const loading = ref(false);
const saving = ref(false);
const exporting = ref(false);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const filters = reactive({ keyword: '', roleCode: undefined, employmentStatus: undefined, enabled: undefined });
const emptyForm = () => ({
  id: null, username: '', roleCode: 'EMPLOYEE', password: '', enabled: true,
  employeeNo: '', name: '', gender: 'M', department: '', employeeCategory: 'DIRECT',
  hireDate: '', leaveDate: '', employmentStatus: 'ACTIVE', children: []
});
const form = reactive(emptyForm());

const error = e => Message.error({ content: e.message || '操作失败', duration: 5000 });
const roleLabel = v => ({ EMPLOYEE: '员工', HR: 'HR', FINANCE: '财务', ADMIN: '管理员' })[v] || v || '-';
const statusLabel = v => ({ ACTIVE: '在职', RESIGNED: '离职', RETIRED: '退休' })[v] || v || '-';
const categoryLabel = v => ({ MANAGEMENT: '管理', DIRECT: '直接员工', INDIRECT: '间接员工' })[v] || '直接员工';
const todayStr = () => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
let childSeq = 0;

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
  if (filters.employmentStatus) params.employmentStatus = filters.employmentStatus;
  if (filters.enabled !== undefined && filters.enabled !== null && filters.enabled !== '') params.enabled = filters.enabled;
  return params;
};
const load = async () => {
  loading.value = true;
  try {
    const r = await accounts({ ...queryParams(), page: page.value, pageSize: pageSize.value });
    items.value = r.data.items || [];
    total.value = r.data.total ?? 0;
  } catch (err) {
    error(err);
  } finally {
    loading.value = false;
  }
};
const search = () => { page.value = 1; load(); };
const resetFilters = () => {
  Object.assign(filters, { keyword: '', roleCode: undefined, employmentStatus: undefined, enabled: undefined });
  search();
};
const onPageChange = p => { page.value = p; load(); };
const onPageSizeChange = s => { pageSize.value = s; page.value = 1; load(); };

const addChildRow = () => { form.children.push({ key: `new-${++childSeq}`, id: null, childName: '', gender: 'M', birthDate: '', disabled: false, disabledDate: '' }); };
const removeChildRow = idx => { form.children.splice(idx, 1); };
const onChildDisabledChange = (c, checked) => { if (checked && !c.disabledDate) c.disabledDate = todayStr(); };

const openCreate = () => {
  Object.assign(form, emptyForm());
  visible.value = true;
};
const openEdit = async r => {
  try {
    const res = await account(r.id);
    const d = res.data || {};
    Object.assign(form, {
      id: d.id,
      username: d.username || '',
      roleCode: d.role_code || 'EMPLOYEE',
      password: '',
      enabled: d.enabled !== false,
      employeeNo: d.employee_no || '',
      name: d.name || '',
      gender: d.gender || 'M',
      department: d.department || '',
      employeeCategory: d.employee_category || 'DIRECT',
      hireDate: formatDate(d.hire_date, ''),
      leaveDate: formatDate(d.leave_date, ''),
      employmentStatus: d.employment_status || 'ACTIVE',
      children: (d.children || []).map(c => ({
        key: `c-${c.id}`,
        id: c.id,
        childName: c.child_name || '',
        gender: c.gender || 'M',
        birthDate: formatDate(c.birth_date, ''),
        disabled: c.enabled === false,
        disabledDate: formatDate(c.disabled_date, '')
      }))
    });
    visible.value = true;
  } catch (e) {
    error(e);
  }
};

const save = async () => {
  if (saving.value) return;
  try {
    if (!form.employeeNo.trim()) throw new Error('工号不能为空');
    if (!form.name.trim()) throw new Error('姓名不能为空');
    if (!form.hireDate) throw new Error('入职日期不能为空');
    if (!form.id) {
      if (!form.password) throw new Error('初始密码不能为空');
      validatePwd(form.password);
    }
    for (let i = 0; i < form.children.length; i += 1) {
      const c = form.children[i];
      if (!c.childName.trim()) throw new Error(`第${i + 1}行子女姓名不能为空`);
      if (c.disabled && !c.disabledDate) throw new Error(`第${i + 1}行子女已停用，请选择停用起始日期`);
    }
    const payload = {
      username: form.username.trim(),
      roleCode: form.roleCode,
      enabled: form.enabled,
      employeeNo: form.employeeNo.trim(),
      name: form.name.trim(),
      gender: form.gender,
      department: form.department,
      employeeCategory: form.employeeCategory,
      hireDate: form.hireDate,
      leaveDate: form.leaveDate || null,
      employmentStatus: form.employmentStatus,
      children: form.children.map(c => ({
        id: c.id || undefined,
        childName: c.childName.trim(),
        gender: c.gender,
        birthDate: c.birthDate || null,
        enabled: !c.disabled,
        disabledDate: c.disabled ? c.disabledDate : null
      }))
    };
    saving.value = true;
    if (form.id) await updateAccount(form.id, payload);
    else await createAccount({ ...payload, password: form.password });
    visible.value = false;
    Message.success('账号已保存');
    load();
  } catch (e) {
    error(e);
  } finally {
    saving.value = false;
  }
};

const reset = async r => {
  const pwd = window.prompt(`请输入新密码（${pwdHint.value}）`);
  if (!pwd) return;
  try {
    validatePwd(pwd);
    await resetAccountPassword(r.id, { password: pwd });
    Message.success('密码已重置');
  } catch (e) {
    error(e);
  }
};
const toggle = async r => {
  try {
    if (r.enabled) await disableAccount(r.id);
    else await enableAccount(r.id);
    Message.success(r.enabled ? '账号及员工信息已停用' : '账号已启用');
    load();
  } catch (e) {
    error(e);
  }
};
const onFile = async file => {
  try {
    const f = new FormData();
    f.append('file', file);
    const res = await importAccounts(f);
    const d = res.data || {};
    Message.success(`导入成功：新增 ${d.inserted ?? 0}，更新 ${d.updated ?? 0}（新账号初始密码见系统默认密码配置，首次登录需改密）`);
    load();
  } catch (e) {
    error(e);
  }
  return false;
};
const exportMaster = async () => {
  try {
    exporting.value = true;
    const blob = await exportMasterData();
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const name = `master-data-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.xlsx`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    Message.success('主数据已导出');
  } catch (e) {
    error(e);
  } finally {
    exporting.value = false;
  }
};

onMounted(() => { load(); loadPolicy(); });
</script>
<style scoped>
.form-help { font-size: 12px; color: #86909c; margin-top: 4px; }
.section-title { font-weight: 600; font-size: 14px; color: #1d2129; margin: 4px 0 12px; padding-left: 8px; border-left: 3px solid #165dff; display: flex; align-items: center; flex-wrap: wrap; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 16px; }
.child-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
</style>

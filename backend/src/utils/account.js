// 账号归属规则：只有“在职且启用”的员工才允许拥有登录账号。
// 兼容导入解析得到的 camelCase 记录与数据库行（snake_case）。
export function isActiveEmployee(employee) {
  if (!employee) return false;
  const status = employee.employmentStatus ?? employee.employment_status;
  const enabled = employee.enabled;
  return enabled === true && status === 'ACTIVE';
}

export function employmentStatusLabel(status) {
  return { ACTIVE: '在职', RESIGNED: '离职', RETIRED: '退休' }[status] ?? String(status ?? '');
}

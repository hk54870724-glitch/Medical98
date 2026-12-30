// 项目统一日期格式工具：所有日期字段对外展示一律为 YYYY-MM-DD

const pad = (n) => String(n).padStart(2, '0');

// 日期（不含时间）：'YYYY-MM-DD' 原样返回；ISO 串 / Date 对象按本地时区格式化为 YYYY-MM-DD
export function formatDate(value, fallback = '-') {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return fallback;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 时间戳（含时间）：'YYYY-MM-DD HH:mm:ss' 原样返回；ISO 串 / Date 对象按本地时区格式化
export function formatDateTime(value, fallback = '-') {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'string') {
    const s = value.trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return s;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// 报销申请页默认报销日期：每月 20 日结算；
// 当前日期大于 20 日时自动取下一个月的 20 日（如 2026-12-28 → 2027-01-20），否则取当月 20 日
export function defaultApplyDate(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const year = d.getFullYear();
  const month = d.getMonth();
  const target = d.getDate() > 20 ? new Date(year, month + 1, 20) : new Date(year, month, 20);
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-20`;
}

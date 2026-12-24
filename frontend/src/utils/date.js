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

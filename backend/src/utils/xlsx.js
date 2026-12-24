import ExcelJS from 'exceljs';

// 读取 Excel（.xlsx）。入参可以是文件路径或 Buffer，返回 [{ name, rows: string[][] }]，
// 所有单元格统一转成字符串，日期统一转成 YYYY-MM-DD，便于后续按列位置解析。
export async function readWorkbook(input, { sheetNames } = {}) {
  const wb = new ExcelJS.Workbook();
  if (typeof input === 'string') await wb.xlsx.readFile(input);
  else await wb.xlsx.load(input);

  const sheets = [];
  wb.eachSheet(ws => {
    if (sheetNames && !sheetNames.includes(ws.name)) return;
    const rows = [];
    ws.eachRow({ includeEmpty: true }, row => {
      const values = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => { values[colNumber - 1] = cellToText(cell); });
      const width = values.length;
      for (let i = 0; i < width; i += 1) if (values[i] === undefined) values[i] = '';
      rows.push(values);
    });
    while (rows.length && rows[rows.length - 1].every(v => v === '')) rows.pop();
    sheets.push({ name: ws.name, rows });
  });
  return sheets;
}

function cellToText(cell) {
  const v = cell?.value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v).replace(/0+$/, '').replace(/\.$/, '');
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) return toYmd(v);
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map(r => r.text ?? '').join('').trim();
    if ('result' in v) return cellToText({ value: v.result }); // 公式：取计算结果
    if ('text' in v) return String(v.text).trim(); // 超链接
    if ('error' in v) return '';
  }
  return String(v).trim();
}

// Excel 日期序列号 → YYYY-MM-DD（基准 1899-12-30，兼容 Excel 的 1900 闰年问题）
export function excelSerialToYmd(serial) {
  const days = Number(serial);
  if (!Number.isFinite(days) || days <= 0) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.round(days) * 86400000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

// 统一转 YYYY-MM-DD（本地时区 Date；已是 YYYY-MM-DD 文本则原样返回，避免二次时区换算造成跨日）
export function toYmd(date) {
  if (typeof date === 'string') {
    const s = date.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  }
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 兼容 Date 对象、Excel 序列号、以及常见日期文本（2026-09-01 / 2026/9/1 / 2026.9.1 / 20260901 / 2026年9月1日）
export function normalizeDateValue(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return toYmd(value);
  const text = String(value).trim();
  if (!text) return '';
  // 5 位纯数字按 Excel 日期序列号处理（约 1954-01-01 ~ 2064-12-31），避免把 4 位年份误判为日期
  if (/^\d{5}(\.\d+)?$/.test(text)) return excelSerialToYmd(Number(text)) ?? '';
  const ymd = text.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/);
  if (ymd) {
    const [, y, m, d] = ymd;
    const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    return isValidYmd(iso) ? iso : '';
  }
  const compact = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    const iso = `${compact[1]}-${compact[2]}-${compact[3]}`;
    return isValidYmd(iso) ? iso : '';
  }
  return '';
}

function isValidYmd(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

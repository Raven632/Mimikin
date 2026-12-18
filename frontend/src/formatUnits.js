// Размер, версия и время в игре — одним видом на весь интерфейс: «742 МБ», «1,18 ГБ», «v0.2», «9 ч», «1 ч 15 мин».
// Раньше их писали пять своих функций («9.60 GB», «0.1 MB», «Версия 0.2», «9 ч 0 мин»). Свою не заводить — брать отсюда
const MB = 1024 ** 2;
const GB = 1024 ** 3;

// Размер словами языка интерфейса: запятая или точка — по языку, единицы — из locales (tb_unit). До 10 МБ — с десятыми,
// и маленький файл не «0 МБ», а хотя бы 0,1
export const fmtSize = (bytes, t) => {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= GB) return `${(n / GB).toLocaleString(t.lang_id, { maximumFractionDigits: 2 })} ${t.tb_unit.gb}`;
  const mb = n / MB;
  const shown = mb >= 10 ? Math.round(mb) : n ? Math.max(0.1, Math.round(mb * 10) / 10) : 0;
  return `${shown.toLocaleString(t.lang_id, { useGrouping: false, maximumFractionDigits: 1 })} ${t.tb_unit.mb}`;
};

// «20 из 48 МБ»: единица у первого числа лишняя, когда обе стоят в одних и тех же
export const fmtOf = (got, total, t) => {
  const a = fmtSize(got, t);
  const b = fmtSize(total, t);
  const unit = (x) => x.slice(x.lastIndexOf(' ') + 1);
  return t.tb_of(unit(a) === unit(b) ? a.slice(0, a.lastIndexOf(' ')) : a, b);
};

// Версия игры: «v0.2» и у своей игры, и у игры с сайта. Приставку сайта («Version 1.2», «Ver.1.2», «v 1.2») снимаем;
// слово без числа («Final») — как есть
export const fmtVersion = (v) => {
  const s = String(v ?? '').trim().replace(/^v(?:er(?:sion)?)?\.?\s*(?=\d)/i, '');
  if (!s) return '';
  return /^\d/.test(s) ? `v${s}` : s;
};

// 4520 секунд → «1 ч 15 мин», 32400 → «9 ч» (без «0 мин»). Меньше минуты не показываем: это шум
export function formatPlaytime(sec, t) {
  if (!sec || sec < 60) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (!h) return `${m} ${t.unit_min}`;
  return m ? `${h} ${t.unit_h} ${m} ${t.unit_min}` : `${h} ${t.unit_h}`;
}

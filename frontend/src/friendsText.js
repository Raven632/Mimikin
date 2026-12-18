// Чистые части «Друзей в этой игре» — без React и без сети, чтобы их проверял тест (tests/unit/friends-here.test.js)
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
// Ответ сервера — в то, что рисуем; чужое и лишнее не берём (имена режем: сервер уже отдал отображаемое имя)
const part = (p) => (p && num(p.found) > 0 ? { found: num(p.found), total: num(p.total) } : null);
export function toHere(d) {
  if (!d || typeof d !== 'object') return null;
  return {
    share: d.me?.share === 'on' || d.me?.share === 'off' ? d.me.share : '',
    offer: d.offer === true,
    friends: (Array.isArray(d.friends) ? d.friends : []).map((f) => ({
      name: String(f?.name || '').slice(0, 40),
      minutes: num(f?.minutes),
      endings: part(f?.endings),
      scenes: part(f?.scenes),
      rating: Math.min(5, num(f?.rating)),
      status: ['playing', 'done', 'dropped', 'wish'].includes(f?.status) ? f.status : '',
    })).filter((f) => f.name),
  };
}

// Имена у варианта: два имени и «+N», каждое не длиннее 10 знаков; полный список — для чтения с экрана
const CUT = 10;
const cut = (s) => (s.length > CUT ? `${s.slice(0, CUT - 1)}…` : s);
export function whoLabel(names) {
  const list = (names || []).filter((s) => typeof s === 'string' && s);
  const rest = list.length - 2;
  return { text: list.slice(0, 2).map(cut).join(', ') + (rest > 0 ? ` +${rest}` : ''), all: list.join(', ') };
}

// Часы: до часа — минуты, дальше — целые часы. Секунды ничего не добавляют, а точное время выдало бы, когда человек играл
export function hoursText(minutes, t) {
  const m = num(minutes);
  if (!m) return '';
  return m < 60 ? `${m} ${t.unit_min}` : `${Math.round(m / 60)} ${t.unit_h}`;
}

// Кто выбрал вариант j вопроса key: имена из people по номерам сервера
export function pickedBy(picks, key, j) {
  if (!picks || !key) return [];
  const idx = picks.picks?.[key]?.[j];
  return Array.isArray(idx) ? idx.map((i) => picks.people[i]).filter((s) => typeof s === 'string' && s) : [];
}

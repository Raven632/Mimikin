// «Настройки → Задачи»: слова и порядок из ответа сервера (api/src/services/jobs.js). Чистые функции — их проверяют юнит-тесты

export const GROUPS = ['sites', 'lib', 'link', 'service'];
// Порядок слов в итоге: так читается «проверено 342, обновлений 2»
const SUM_ORDER = ['asked', 'checked', 'found', 'updates', 'fresh', 'resumed', 'indexed', 'galleries', 'removed', 'sent', 'steps', 'made', 'errors'];

// Какое состояние показать: идущее важнее прошлого, «ещё не шла» и «выключена» — свои слова
export const stateOf = (job) => {
  if (job.running) return 'running';
  if (job.off) return 'off';
  return job.last?.state || 'none';
};

// Секунды → «1 мин 4 с», «2 ч 6 мин»; меньше секунды и «не шла» — пусто
export const duration = (sec, S, t) => {
  const s = Math.max(0, Math.round(sec));
  if (!s) return '';
  if (s < 60) return `${s} ${S.unit_s}`;
  if (s < 3600) return `${Math.floor(s / 60)} ${t.unit_min}${s % 60 ? ` ${s % 60} ${S.unit_s}` : ''}`;
  const m = Math.round((s % 3600) / 60);
  return `${Math.floor(s / 3600)} ${t.unit_h}${m ? ` ${m} ${t.unit_min}` : ''}`;
};

// «раз в 3 часа»: интервал таймера службы. 0 — своего таймера нет (полная проверка — вручную)
export const everyText = (ms, S) => {
  if (!ms) return S.manual_only;
  const min = Math.round(ms / 60000);
  if (min >= 1440 && min % 1440 === 0) return min === 1440 ? S.every_day : S.every_days(min / 1440);
  if (min >= 60 && min % 60 === 0) return min === 60 ? S.every_hour : S.every_hours(min / 60);
  return S.every_min(min);
};

const clock = (at, lang) => new Date(at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });

// Итог строки в слова: числа (summary) по ключам из set_jobs.sum; пропущено — причиной; ошибка — текстом сервера
export const resultLine = (row, S, lang) => {
  if (!row) return '';
  const sum = row.summary;
  if (row.state === 'skipped') {
    if (sum?.why === 'paused') return S.skip_paused(clock(sum.until, lang));
    if (sum?.why === 'cap') return S.skip_cap;
    // Свой запас ScraperAPI на день кончился (платные проходы) — не сбой: продолжится завтра
    if (sum?.why === 'budget') return S.skip_budget;
    return S.skip_other;
  }
  if (row.state === 'error') return row.error || S.error_unknown;
  const parts = sum ? SUM_ORDER.filter((k) => Number.isFinite(sum[k]) && S.sum[k]).map((k) => S.sum[k](sum[k])) : [];
  if (row.state === 'interrupted') return [S.interrupted, ...parts].join(', ');
  if (row.state === 'partial') return [...parts, S.partial_hint].join(', ');
  return parts.join(', ');
};

// Почему «Запустить сейчас» стоит без хода: слова под кнопкой. '' — можно
export const blockText = (job, S, lang) => {
  if (job.running) return S.blocked.running;
  const why = job.blocked || job.off;
  if (!why) return '';
  if (why === 'paused') return S.blocked.paused(clock(job.until, lang));
  return S.blocked[why] || '';
};

// «Сейчас» — идущее и упавшее; дальше группы. Свёрнутое в «Служебные» остаётся своей группой
export const split = (jobs) => {
  const now = jobs.filter((j) => j.running || (j.last?.state === 'error'));
  const rest = jobs.filter((j) => !now.includes(j));
  return { now, groups: GROUPS.map((g) => [g, rest.filter((j) => j.group === g)]).filter(([, list]) => list.length) };
};

// Название сцены для показа (плитка, плеер): без переносов строк, без номера двойника «(2)», без служебного кода в начале
// («EV005», «[EV91_07]», «079:») и пометки «(代碼)», без слова, оборванного посередине. Сервер режет название по длине и не
// смотрит на слова (api galleryScenes: первая реплика как название — 60 знаков, название с местом — 80), полного названия у
// плитки нет — такой кусок кончаем на границе слова многоточием. Чистим при показе: пересборка галерей не нужна. Звать один
// раз на сырую строку: длина 60 — признак обреза только у неё
import { TECH_NAME } from './keyName.js';

const FIRST = 60;        // firstText и guestTitle: первая реплика как название
const WHOLE = 80;        // sceneTitle и retitle: название целиком, «название — место»
const PLACE = ' — ';     // retitle: место через тире
// Конец фразы: кусок кончился на нём — слово целое, многоточие не нужно
const END = /[.!?…。！？」』"”)）~～♡♥❤]$/u;
// Служебный код в начале: «EV005 », «EV005庭師», «[EV91_07]», «[318]», «[EV]», «[CG]», «079:», «101:勉強». Скобки — только
// с кодом (EV, CG, цифры): «[Maria] Bath» и «[Prologue] …» — часть названия. Число с двоеточием — код, только если начинается
// с нуля или слово идёт сразу за двоеточием: «2024: A Space…» и «12:00» остаются
const CODE = /^(?:\[(?:EV|CG)?[\d_-]*\]\s*|EV\d+[a-z]?(?:[\s_:-]+|(?=\P{ASCII}))|0\d{1,3}[:：]\s*(?=\D)|\d{2,4}[:：](?=[^\s\d]))/u;
// Пометка «код» у имени события (китайские переводы: «阿花醬 (代碼)»)
const CODE_MARK = /\s*[(（](?:代碼|代码|コード)[)）]/g;
const TWIN = /\s+\(\d+\)$/;
const TWIN_CUT = /\s+\(\d*$/;
const letters = (s) => (s.match(/[\p{L}\p{N}]/gu) || []).length;

// Обрезанный кусок: оборванное слово убираем (слова через пробел), без пробелов (японский, китайский) — как есть; в конце «…»
const clip = (p) => {
  const s = p.replace(/\s+/g, ' ');
  const t = s.trimEnd();
  // Обрезали после конца фразы — как есть; после пробела или знака («plump,») — последнее слово целое
  if (END.test(t)) return t;
  const sp = t.lastIndexOf(' ');
  const head = t.length < s.length || !/[\p{L}\p{N}]$/u.test(t) || sp <= t.length * 0.4 ? t : t.slice(0, sp);
  return `${head.replace(/[\s,.;:、，。(（「『"“'‘—–-]+$/u, '')}…`;
};

export function tidyTitle(raw) {
  const src = String(raw ?? '');
  // Номер, которым галерея различает одинаковые названия вкладки («… 2», galleryView sceneRows), — после обрезанного куска
  const no = /^([\s\S]*\S) (\d+)$/.exec(src);
  if (no && (no[1].length === FIRST || no[1].length === WHOLE)) return `${tidyTitle(no[1])} ${no[2]}`;
  let t = src;
  // Двойник «(2)» целиком — убираем; обрезанный 80-м знаком («… (1») — тоже, и само название тогда не обрезано
  let cut = t.length === WHOLE;
  if (TWIN.test(t)) { t = t.replace(TWIN, ''); cut = false; } else if (cut && TWIN_CUT.test(t)) { t = t.replace(TWIN_CUT, ''); cut = false; }
  const parts = t.split(PLACE);
  if (parts[0].length === FIRST) parts[0] = clip(parts[0]);
  else if (cut && parts.length === 1) parts[0] = clip(parts[0]);
  if (cut && parts.length > 1) parts[parts.length - 1] = clip(parts[parts.length - 1]);
  const out = parts.map((p, i) => {
    let s = p.replace(CODE_MARK, '').replace(/\s+/g, ' ').trim();
    if (i === 0) { const x = s.replace(CODE, ''); if (letters(x) >= 2) s = x; }
    return s;
  }).filter(Boolean).join(PLACE);
  return out || src.replace(/\s+/g, ' ').trim();
}

// Своего названия у сцены нет: служебное слово («Сцена 12», «Self Event1»), код («EV007», «#8») или один номер. Слова — как у сервера
// (api galleryScenes, NO_NAME) и как их пишут переводы. Последнее число могла дописать галерея (sceneRows): так она различает одинаковые
const SERVICE = /^(?:ev|(?:(?:self|common)\s*)?events?|scenes?|сцена|событие|szene|ereignis|(?:コモン)?イベント|シーン|段階|场景|場景|事件)?[\s._-]*\d*$/iu;
export const isNameless = (name) => [name, name.replace(/ \d+$/, '')].some((x) => TECH_NAME.test(x) || SERVICE.test(x));

// Вариант выбора, который игра рисует кнопкой-картинкой: подпись целиком «имя|x|y» — имя рисунка и место на экране. Показываем имя без места
// и подчёркиваний, а без букв — по номеру. Только для глаз: ищем и помним по подписи как есть
export function optionName(label, k, s) {
  const m = /^([^|\n]+)(?:\|-?\d+){2,}$/.exec(label);
  if (!m) return label;
  return /\p{L}/u.test(m[1]) ? m[1].replace(/_/g, ' ') : s.choice_nth(k + 1);
}

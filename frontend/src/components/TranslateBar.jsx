import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { errorText, httpError, serverWords } from '../apiError';
import { confirmDialog } from '../confirm';
import { timeAgo } from '../formatAgo';
import { languageName } from '../formatLanguage';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import GameCheck from './GameCheck';
import Picker from './Picker';
import PicturesPanel from './PicturesPanel';
import StateView from './StateView';
import WordsPanel from './WordsPanel';
import { peopleApi, wordsChanged } from '../peopleData';
import { IconClose, IconSettings } from './icons';

const LANGS = ['en', 'ru', 'de'];
// Разделы окна «Настройки перевода»
const SECTIONS = ['lang', 'words', 'check', 'screen', 'lines', 'pics', 'game', 'file'];
const ENGINE_NAMES = { deepl: 'DeepL', microsoft: 'Microsoft', google: 'Google', libre: 'LibreTranslate' };
// Служба человеку — по имени, а не «microsoft»; незнакомую — как прислал сервер. Нейросеть — как назвал её сервер по адресу
// (status.engineNames: «DeepSeek»), другая служба — словом языка (tl_llm)
const nameOf = (id, st = null, t = null) => (id === 'llm' ? st?.engineNames?.llm || t?.tl_llm || 'LLM' : ENGINE_NAMES[id] || id || '');
// Осталась одна нейросеть, и встала она из-за денег на счёте (402), а не из-за лимита месяца
const onlyLlm = (st) => st.engines?.length === 1 && st.engines[0] === 'llm';
const SHOWN = 50;
// Так ошибку сохранял прежний сервер: 23 — таймаут (DOMException), «fetch failed» — нет сети. Игра стоит с ней, пока её не
// запустят снова, — показываем тем же понятным текстом, а не «Перевод остановился: 23»
const OLD_ERRORS = { 23: 'timeout', 'fetch failed': 'network' };
// Почему встал перевод: код (quota, timeout, network, busy; «engine:DeepL:403» — служба отказала,
// api/src/services/translate.js) или текст сервера. При лимите служба названа, только когда она одна: иначе кончились все
const tlErrorLine = (t, st) => {
  const error = OLD_ERRORS[st.error] || st.error;
  if (error === 'quota' && onlyLlm(st)) return t.tl_error.money(nameOf('llm', st, t));
  const own = t.tl_error[error];
  if (typeof own === 'function') return own(nameOf(error === 'quota' ? (st.engines?.length === 1 ? st.engines[0] : '') : st.engine, st, t));
  if (own) return own;
  const refused = /^engine:([^:]+):(\d+)$/.exec(error);
  return t.tl_error_other(refused ? t.tl_engine_refused(refused[1], Number(refused[2])) : serverWords(t, error));
};
// Продолжит ли перевод сам и когда (status.resumeAt, ISO): «через 10 минут», «завтра». Время прошло, а опрос ещё не
// увидел запуска — «с минуты на минуту». Лимит без срока сервер всё равно проверяет сам (раз в сутки) — так и пишем
const resumeLine = (t, lang, st) => {
  const at = Date.parse(st.resumeAt || '');
  if (Number.isFinite(at)) return at - Date.now() < 60e3 ? t.tl_resume_soon : t.tl_resume_at(timeAgo(at, lang));
  return st.state === 'error' && st.error === 'quota' && st.engines?.length ? (onlyLlm(st) ? t.tl_resume_money : t.tl_resume_quota) : '';
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const send = async (url, options = {}) => {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);
  return data;
};
const post = (url, body) => send(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

// «Перевод» в окне игры (сервер: services/translate.js). Язык — выключатель: включил — сервер переводит
// то, чего ещё нет в словаре, и со следующего запуска игра получает текст с переводом; выключил — снова
// оригинал (игра на диске не меняется). Ход перевода — опросом, пока он идёт. Готовый перевод (MTool,
// свой файл) — загрузить файлом. Включить перевод — с вопросом: сколько строк уйдёт службе и сколько её
// лимита останется (нажал случайно — ничего не потрачено). В вопросе два ответа: «по ходу игры» (сразу — меню
// и начало, дальше — локации, куда дошёл игрок: так дешевле) или вся игра сразу; «Перевести всю игру» потом — тоже
// с ценой. «Проверить» — слипшиеся слова и текст, который не влезет в окно, даже когда игра ужмёт его сама
// (сервер: utils/tlcheck.js)
// known — игра на языке, который человек знает («Настройки → Общие»): вместо полосы — строка «перевод не
// нужен» с «Всё равно перевести». Перевод уже включён — полоса видна всегда: его надо мочь выключить.
// В карточке игры — одна строка (язык, ход, «Пауза»/«Продолжить», что требует внимания); редкие инструменты —
// проверка, строки, текст на картинках, проверка в игре, файл перевода — в окне «Настройки перевода»
// onRunning(true|false) — идёт ли перевод: окно игры ставит точку на ярлык вкладки «Перевод»
const TranslateBar = ({ game, t, lang, notify, known = false, onRunning, onLang }) => {
  const [st, setSt] = useState(null);
  // Первое чтение не удалось — без вечного мимика: вкладка пуста, как было до него
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState(null);
  const [anyway, setAnyway] = useState(false);
  // Окно «Настройки перевода» и его раздел
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState('lang');
  // «Проверить в игре» из строки в карточке — проверка начинается сама (метка — время нажатия)
  const [autoCheck, setAutoCheck] = useState(0);
  // Текст на картинках: undefined — ещё не знаем, null — службы распознавания нет (и раздела в окне нет), иначе — сколько
  // подписей ждут проверки, для строки в карточке
  const [pics, setPics] = useState(undefined);
  const base = `/api/games/${encodeURIComponent(game.id)}/translation`;
  // Служба по имени — с именем нейросети от сервера (status.engineNames)
  const engineName = (id) => nameOf(id, st, t);
  const gameName = game.displayTitle || game.title;
  // Язык интерфейса: в choose(lang) имя lang занято языком перевода
  const ui = lang;

  // Есть ли служба картинок и сколько подписей ждёт проверки: один раз и после закрытия окна (там их проверяют). И при
  // выключенном переводе: без службы раздел «Текст на картинках» обещал найти подписи, а кнопки не было
  useEffect(() => {
    if (open) return undefined;
    let alive = true;
    // light: без обхода папки игры — у большой игры он занимал десятки секунд на каждое открытие окна
    send(`/api/games/${encodeURIComponent(game.id)}/pictures?light=1`).then((d) => { if (alive) setPics(d?.configured ? d : null); }).catch(() => {});
    return () => { alive = false; };
  }, [game.id, open]);
  // Идёт разбор картинок (запущен вместе с переводом): ход — в строке карточки, опрос раз в 2 с. В открытом окне ход
  // опрашивает сам раздел «Текст на картинках»
  const picsGoing = pics?.state === 'running' || pics?.state === 'queued';
  useEffect(() => {
    if (!picsGoing || open) return undefined;
    const timer = setInterval(() => {
      send(`/api/games/${encodeURIComponent(game.id)}/pictures?light=1`).then((d) => setPics(d?.configured ? d : null)).catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [game.id, picsGoing, open]);
  const openSettings = (key) => {
    setSection(key);
    // Перевод готов, а в игре его ещё не проверяли — «Проверить в игре» сразу и запускает проверку
    setAutoCheck(key === 'game' && st?.state === 'done' && !st?.check ? Date.now() : 0);
    setOpen(true);
  };

  useEffect(() => {
    let alive = true;
    let timer = null;
    const load = () => send(base).then((d) => {
      if (!alive) return;
      setSt(d);
      if (d.state === 'running' || d.state === 'queued') { timer = setTimeout(load, 2000); return; }
      // Ждёт, чтобы продолжить самому (сбой связи, лимит): спросить снова к этому времени, но не реже раза в минуту —
      // иначе запуск не заметен, а «через 10 минут» на экране устаревает
      const wait = Date.parse(d.resumeAt || '') - Date.now();
      if (Number.isFinite(wait)) timer = setTimeout(load, Math.min(60e3, Math.max(5e3, wait + 3e3)));
    }).catch(() => { if (alive) setLost(true); });
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [base, busy]);

  const going = st?.state === 'running' || st?.state === 'queued';
  useEffect(() => { onRunning?.(going); }, [going, onRunning]);
  // Язык перевода — окну игры, для чипа рядом с кодом
  const tlLang = st?.lang || null;
  useEffect(() => { onLang?.(tlLang); }, [tlLang, onLang]);

  const act = async (fn) => {
    setBusy(true);
    try {
      setSt(await fn());
    } catch (e) {
      notify(errorText(t, e), 'error');
    } finally {
      setBusy(false);
    }
  };
  // Цена в вопросе (estimate): строки и знаки к оплате, остаток лимита и что будет, когда он кончится. after — что
  // сервер сделает, когда кончится DeepL: другая служба или ожидание ('wait'); говорим о нём, только если лимита может
  // не хватить. Первая служба настроек уже кончилась — переводит следующая, так и говорим.
  // both — вопрос с выбором «по ходу игры или вся игра» (estimate.play): первой строкой обе цены, остальное то же.
  // Доли того, что осталось перевести, в процентах: late — переводится по событию, перед его репликой (estimate.play.late),
  // outside — по ходу игры не переводится вовсе (estimate.play.outside)
  const share = (est, key) => (est.chars > 0 ? Math.round(((est.play?.[key] || 0) / est.chars) * 100) : 0);
  // Первая служба — из оценки (est.first): очередь у каждого языка своя, а st.engines — по языку, что включён сейчас. Нейросеть —
  // ещё и цена в $ и время (est.cost); у неё не лимит, а счёт — так и говорим
  const priceText = (est, code, both = false) => {
    const name = engineName(est.engine);
    const first = est.first ?? st?.engines?.[0];
    const short = est.left == null || est.chars > est.left;
    const after = est.engine === 'deepl' && est.after && est.after !== est.engine && short
      ? (est.after === 'wait' ? t.tl_confirm_wait(name) : t.tl_confirm_after(name, engineName(est.after))) : '';
    return [
      both ? t.tl_confirm_play_text(t.tl_names[code], name, est.play.base, est.play.perMap, est.chars, est.left, share(est, 'outside'), share(est, 'late'))
        : t.tl_confirm_text(t.tl_names[code], name, est.todo, est.chars, est.left),
      est.cost ? t.tl_confirm_llm(name, est.cost, both) : '',
      first && est.engine !== first ? (first === 'llm' ? t.tl_confirm_out_money : t.tl_confirm_out)(engineName(first), name) : '',
      after,
      t.tl_confirm_stop,
    ].filter(Boolean).join(' ');
  };
  // Что видно в вопросе сразу, а не в подробностях: бесплатного лимита или денег на счёте на всё не хватит. whole — вопрос с
  // выбором: там «всё» — это вся игра
  const shortOf = (est, whole = false) => {
    const name = engineName(est.engine);
    if (est.left != null && est.chars > est.left) return t.tl_ask_short_limit(name, whole);
    const b = est.cost?.balance;
    return b?.currency === 'USD' && est.cost.usd && b.total < est.cost.usd[1] ? t.tl_ask_short_money(name) : '';
  };
  // Вопрос о цене (ConfirmDialog, request.more): под заголовком — игра, язык и служба; цена — прямо на кнопке (go и other —
  // [подпись, цена]); на виду только короткий text, остальное (more) свёрнуто под «Подробнее о цене»
  const priceAsk = (code, { title, text, go, other = null, engine, more }) => ({
    title,
    name: t.tl_ask_sub(gameName, t.tl_into[code] || t.tl_names[code], engineName(engine)),
    text,
    confirmLabel: go[0],
    confirmNote: go[1],
    ...(other ? { otherLabel: other[0], otherNote: other[1] } : {}),
    more,
    moreLabel: t.tl_ask_more,
  });
  // Вопрос перед прогоном: est — оценка (null — не узнали), code — язык. Спрашиваем, только когда что-то уйдёт в службу:
  // всё уже в словаре или служб нет — тратить нечего, ответ сразу true. Службы есть, а лимиты кончились — тоже спрашиваем:
  // перевод начнётся не сразу. choice — сервер посчитал цену «по ходу игры» (estimate.play): она главной кнопкой (дешевле),
  // вся игра — второй; ответ тогда — выбранный режим, 'play' или 'all'
  const askPrice = async (est, code, { choice = false, title = t.tl_confirm_title, picNote = '' } = {}) => {
    const later = est && est.todo > 0 && !est.engine && st?.engines?.length > 0;
    if (est && !(est.todo > 0 && est.engine) && !later) return true;
    // Оценки нет — цен тоже: обычный вопрос без цифр
    if (!est) return confirmDialog({ title, name: gameName, text: [t.tl_confirm_unknown(t.tl_names[code]), picNote].filter(Boolean).join(' '), confirmLabel: t.tl_confirm_go });
    const both = choice && !!est.play;
    // Лимиты кончились: служба в вопросе — первая из настроек, она и начнёт, когда лимит обновится
    const engine = later ? est.first ?? st.engines[0] : est.engine;
    const whole = t.tl_price_all(est.chars, est.cost);
    const ok = await confirmDialog(priceAsk(code, {
      title: both ? t.tl_confirm_play_title : title,
      text: [both ? t.tl_ask_play_short : '', later ? t.tl_confirm_later_note : shortOf(est, both), picNote].filter(Boolean).join(' '),
      go: both ? [t.tl_confirm_play_go, t.tl_price_play(est.play.base, est.play.perMap, est.cost)] : [t.tl_confirm_go, whole],
      other: both ? [t.tl_confirm_whole_go, whole] : null,
      engine,
      more: [!later ? priceText(est, code, both)
        : both ? t.tl_confirm_play_text(t.tl_names[code], engineName(engine), est.play.base, est.play.perMap, est.chars, null, share(est, 'outside'), share(est, 'late'))
          : t.tl_confirm_later(t.tl_names[code], est.todo), picNote && t.tl_confirm_pics_more].filter(Boolean).join(' '),
    }));
    if (!both || !ok) return ok;
    return ok === 'other' ? 'all' : 'play';
  };
  const choose = async (lang) => {
    setCheck(null);
    let ok = true;
    let picsStart = null;
    if (lang) {
      // Пока спрашиваем — кнопки заняты: второе нажатие не задаст второй вопрос
      setBusy(true);
      try {
        let est = null;
        // Картинки меню разбираются вместе с переводом: только картинки интерфейса, без оплаты. Запрос — light (без обхода
        // папки игры); нет службы или нечего разбирать — флага нет
        const [e, pi] = await Promise.all([
          send(`${base}/estimate?lang=${lang}`).catch(() => null), // без оценки — спросим без цифр
          send(`/api/games/${encodeURIComponent(game.id)}/pictures?light=1`).catch(() => null),
        ]);
        est = e;
        if (pi?.configured && pi.available && !picsGoing && (pi.estimate?.ui?.todo > 0 || pi.estimateLater)) picsStart = pi;
        const picNote = !picsStart ? '' : picsStart.estimate
          ? t.tl_confirm_pics(picsStart.estimate.ui.todo, Math.max(1, Math.round(picsStart.estimate.ui.seconds / 60))) : t.tl_confirm_pics_later;
        // В файлах игры уже есть текст на этом языке (data_ru, languages…), а платить за перевод собираются: сначала скажем об этом.
        // Только когда что-то уйдёт службе (как и вопрос о цене); игру на этом языке Mimikin не включает — текст честный
        const own = game.textLang?.langs?.includes(lang) && game.textLang.main !== lang;
        if (own && (!est || est.todo > 0)) {
          const where = (game.textLang.from?.[lang] || []).join(', ');
          ok = await confirmDialog({ title: t.tl_own_title, name: gameName, text: t.tl_own_text(languageName(lang, ui), where), confirmLabel: t.kl_translate_anyway });
        }
        if (ok) ok = await askPrice(est, lang, { choice: true, picNote });
      } finally {
        setBusy(false);
      }
      if (!ok) return;
    }
    // Режим — только когда человек выбрал его в вопросе; не спрашивали — сервер оставит прежний
    const mode = typeof ok === 'string' ? ok : null;
    await act(async () => {
      const next = await post(base, { lang, ...(mode ? { mode } : {}), ...(picsStart ? { pictures: true } : {}) });
      if (picsStart) setPics({ ...picsStart, state: 'queued', done: 0, total: 0 });
      else if (!lang && picsGoing) setPics({ ...pics, state: 'paused' });
      notify(t.tl_relaunch, 'info');
      return next;
    });
  };
  // «Перевести всю игру» в режиме «по ходу игры»: сначала цена всего, что осталось (estimate.chars — вся игра), потом
  // сервер ставит в очередь всю игру (translation/mode)
  const wholeGame = async () => {
    setBusy(true);
    let ok;
    try {
      const est = await send(`${base}/estimate?lang=${st.lang}`).catch(() => null);
      ok = await askPrice(est, st.lang, { title: t.tl_mode_all_title });
    } finally {
      setBusy(false);
    }
    if (ok) await act(() => post(`${base}/mode`, { mode: 'all' }));
  };
  // Вопрос «Перевести заново»: с ценой (est знает службу) — цена на кнопке, заметка на виду, подробности свёрнуты; цены нет —
  // обычный вопрос с заметкой
  const redoAsk = (est, title, note, go) => (est?.engine
    ? priceAsk(st.lang, { title, text: [note, shortOf(est)].filter(Boolean).join(' '), go: [go, t.tl_price_all(est.chars, est.cost)], engine: est.engine, more: priceText(est, st.lang) })
    : { title, name: gameName, text: note, confirmLabel: go });
  // «Перевести заново»: lines — выбранные строки, без них — вся игра. Сначала — сколько это стоит
  const redo = async (lines = null) => {
    setBusy(true);
    let ok;
    try {
      const est = await post(`${base}/estimate-redo`, lines ? { lines } : {}).catch(() => null);
      if (est && !est.todo) { notify(t.tl_redo_nothing, 'info'); return; }
      ok = await confirmDialog(redoAsk(est, lines ? t.tl_redo_lines_title(lines.length) : t.tl_redo_title, t.tl_redo_note, t.tl_redo_go));
    } finally {
      setBusy(false);
    }
    if (!ok) return false;
    await act(async () => {
      const next = await post(`${base}/redo`, lines ? { lines } : {});
      notify(t.tl_relaunch, 'info');
      return next;
    });
    return true;
  };
  // «На экране»: выбранные слова, что игра нарисовала в оригинале. Сначала цена (screen/estimate), вопрос с ценой на кнопке — тот
  // же, что у «Перевести заново», потом в очередь
  const screenGo = async (lines) => {
    setBusy(true);
    let ok;
    try {
      const est = await post(`${base}/screen/estimate`, { lines }).catch(() => null);
      if (est && !est.todo) { notify(t.tl_redo_nothing, 'info'); return false; }
      ok = await confirmDialog(redoAsk(est, t.tl_screen_title(lines.length), t.tl_screen_note, t.tl_screen_go));
    } finally {
      setBusy(false);
    }
    if (!ok) return false;
    await act(async () => {
      const next = await post(`${base}/screen`, { lines });
      notify(t.tl_relaunch, 'info');
      return next;
    });
    return true;
  };
  // «Перевести заново» по режиму сервера (body — { mode, … }): сначала цена (estimate-redo с тем же body), потом вопрос.
  // ask(est) — заголовок, заметка и кнопка вопроса; вернул строку — спрашивать не о чем, она уходит подсказкой
  const redoBy = async (body, ask) => {
    setBusy(true);
    let ok;
    try {
      const est = await post(`${base}/estimate-redo`, body).catch(() => null);
      if (est && !est.todo) { notify(t.tl_redo_nothing, 'info'); return; }
      const q = ask(est);
      if (typeof q === 'string') { notify(q, 'info'); return; }
      ok = await confirmDialog(redoAsk(est, q.title, q.note, q.go));
    } finally {
      setBusy(false);
    }
    if (!ok) return;
    await act(async () => {
      const next = await post(`${base}/redo`, body);
      notify(t.tl_relaunch, 'info');
      return next;
    });
  };
  // «Перевести заново целыми репликами»: реплики, показанные прежним переводом по строкам
  const redoWhole = () => redoBy({ mode: 'whole' }, (est) => ({ title: t.tl_whole_title, note: est ? t.tl_whole_note(est.messages) : '', go: t.tl_whole_go }));
  // «Перевести заново то, что сделал Microsoft»: строки, переведённые не первой службой. Взялась бы за них та же служба
  // или хуже по порядку настроек (лимит DeepL ещё не обновился) — повтор потратил бы знаки впустую, вопроса не задаём.
  // Тот же порядок, что у сервера (translate.js, better): иначе вопрос с ценой кончился бы отказом tl-same-engine
  const notBetter = (a, b) => {
    const list = st?.engines || [];
    const at = (e) => (list.includes(e) ? list.indexOf(e) : 99);
    return at(a) >= at(b);
  };
  const redoEngine = (engine) => redoBy({ mode: 'engine', engine }, (est) => (est && (!est.engine || notBetter(est.engine, engine))
    ? t.tl_engine_redo_wait(engineName(engine), engineName('deepl'))
    : { title: t.tl_engine_redo_title(engineName(engine)), note: t.tl_redo_note, go: t.tl_redo_go }));
  const runCheck = () => act(async () => {
    setCheck(await send(`${base}/check`));
    return send(base);
  });
  const runFix = () => act(async () => {
    const r = await post(`${base}/fix`);
    notify(t.tl_fixed(r.fixed), r.fixed ? 'success' : 'info');
    setCheck(await send(`${base}/check`));
    return send(base);
  });
  // «Перевести заново» из «Проверки» — тот же вопрос с ценой, что в «Строках». Строки ушли в перевод — итог проверки
  // устарел, его убираем
  const redoChecked = async (lines) => { if (await redo(lines)) setCheck(null); };
  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !st?.lang) return;
    await act(async () => {
      const r = await post(`${base}/import`, { lang: st.lang, content: await file.text() });
      notify(t.tl_imported(r.matched, r.total), r.matched ? 'success' : 'info');
      return send(base);
    });
  };

  // Пока статус не пришёл — мимик через 250 мс (StateView), а не пустая вкладка
  if (!st) return lost ? null : <StateView kind="loading" title={t.tl_reading} />;
  const on = !!st.lang;
  if (known && !on && !anyway) {
    return (
      <p className="known-lang-note">
        {t.kl_known_note}
        <button type="button" className="meta-status-btn" onClick={() => setAnyway(true)}>{t.kl_translate_anyway}</button>
      </p>
    );
  }
  const running = st.state === 'running' || st.state === 'queued';
  // «По ходу игры» (status.mode 'play'): строки done/total — только то, до чего дошёл игрок, поэтому вместо них — сколько
  // локаций, где он был, уже переведено (status.maps)
  const play = st.mode === 'play';
  // Полоса считает то же, что текст рядом: по ходу игры — локации, где игрок был. Пока он нигде не был, переводится начало
  // игры, а текст чисел не называет — полоса по строкам начала
  const [barDone, barTotal] = play && st.maps?.seen > 0 ? [st.maps.done, st.maps.seen] : [st.done, st.total];
  const pct = barTotal ? Math.round((barDone / barTotal) * 100) : 0;
  const playLine = play && st.maps ? t.tl_state.play(st.maps.done, st.maps.seen, st.maps.total) : '';
  const stateText = st.state === 'queued' ? t.tl_state.queued
    : playLine && ['running', 'done'].includes(st.state) ? playLine
      : playLine && st.state === 'paused' ? t.tl_state.play_paused(playLine)
        : st.state === 'running' ? t.tl_state.running(st.done, st.total)
          : st.state === 'done' ? t.tl_state.done(st.total)
            : st.state === 'paused' ? t.tl_state.paused(st.done, st.total) : '';
  const canResume = (st.state === 'paused' || (st.state === 'error' && st.error !== 'no-data')) && st.engines?.length > 0;
  const pauseBtn = running && <button type="button" className="meta-status-btn" disabled={busy} onClick={() => act(() => post(`${base}/pause`))}>{t.tl_pause}</button>;
  const resumeBtn = canResume && <button type="button" className="meta-status-btn" disabled={busy} onClick={() => act(() => post(`${base}/resume`))}>{t.tl_resume}</button>;
  // «Перевести всю игру» — в режиме «по ходу игры»: и то, куда игрок ещё не дошёл. Сначала — цена
  const wholeBtn = on && play && <button type="button" className="meta-status-btn" disabled={busy} data-tip={t.tl_mode_all_hint} onClick={wholeGame}>{t.tl_mode_all}</button>;
  const progress = (st.state === 'running' || st.state === 'paused') && barTotal > 0 && (
    <div className="tl-track" role="progressbar" aria-valuemin={0} aria-valuemax={barTotal} aria-valuenow={barDone}><span style={{ width: `${pct}%` }} /></div>
  );
  // Строка хода: служба — по имени. После прогона — сколько знаков ушло каким службам (status.spent), в порядке очереди языка,
  // и сколько кусков ушло второй раз (status.retried): из-за них знаков больше, чем было в вопросе. У нейросети — $ (status.cost),
  // если сервер знает её цены
  const rank = (id) => { const i = st.engines?.indexOf(id) ?? -1; return i < 0 ? 99 : i; };
  const usdOf = (id) => (typeof st.cost?.[id]?.usd === 'number' ? st.cost[id].usd : null);
  const spentList = Object.entries(st.spent || {}).filter(([, n]) => n > 0).sort(([a], [b]) => rank(a) - rank(b)).map(([id, n]) => [engineName(id), n, usdOf(id)]);
  const spent = !running && spentList.length ? [t.tl_spent(spentList), st.retried > 0 ? t.tl_retried(st.retried) : ''].filter(Boolean).join(', ') : '';
  const runLine = stateText ? [`${stateText}${st.engine && st.state === 'running' ? `, ${engineName(st.engine)}` : ''}`, spent].filter(Boolean).join(', ') : cap(spent);
  const errorLine = st.state === 'error' ? tlErrorLine(t, st) : '';
  // Продолжит ли сам — своей строкой, не красной: это не ещё одна беда, а что будет дальше
  const waitLine = st.state !== 'running' ? resumeLine(t, lang, st) : '';
  // Ход разбора картинок, запущенного вместе с переводом (в окне его же ведёт раздел «Текст на картинках»)
  const picLine = on && picsGoing ? `${t.pic_title}: ${pics.state === 'queued' ? t.pic_queued : t.pic_running(pics.done, pics.total)}` : '';
  // То же в карточке и в окне
  const status = on && (
    <>
      {progress}
      {picLine && <span className="tl-state">{picLine}</span>}
      {runLine && <span className="tl-state">{runLine}</span>}
      {errorLine && <span className="tl-state tl-error">{errorLine}</span>}
      {waitLine && <span className="tl-state tl-wait">{waitLine}</span>}
    </>
  );
  // Часть игры перевела не DeepL (status.mixed — службы по id): у них нет глоссария имён и «ты/вы». Заметка, плашка и
  // «Перевести заново то, что сделал …» — когда DeepL настроен: без него переводить заново некому
  const mixed = st.engines?.includes('deepl') ? (st.mixed || []).filter((e) => e !== 'deepl') : [];
  // Что требует внимания — строкой в карточке, нажатие ведёт в нужный раздел окна
  const alerts = on ? [
    st.gameErrors?.length > 0 && ['lang', t.tl_alert_errors, true],
    st.check && !st.check.ok && ['game', t.tl_alert_check, true],
    st.failed > 0 && ['lang', t.tl_failed(st.failed), false],
    pics?.state === 'error' && ['pics', `${t.pic_title}: ${t.pic_error}`, true],
    pics?.available && !pics.state && (pics.estimate?.ui?.todo > 0 || pics.estimateLater) && ['pics', t.tl_alert_pics_none, false],
    pics?.review > 0 && ['pics', t.tl_alert_pics(pics.review), false],
    st.state === 'done' && st.done > 0 && !st.check && ['game', t.tl_alert_try, false],
    !running && mixed.length > 0 && ['lang', t.tl_alert_mixed(mixed.map(engineName)), false],
    st.screen > 0 && ['screen', t.tl_alert_screen(st.screen), false],
  ].filter(Boolean) : [];

  return (
    <>
      {/* В карточке игры — одна строка: язык, «Пауза»/«Продолжить» и «Настройки перевода» (всё остальное там), ход — своей
          строкой во всю ширину под ней: в остатке ряда он рвался на три строки. Подписи «Перевод» нет — полоса и так во
          вкладке «Перевод»; для чтения с экрана она — имя группы */}
      <div className="tl-bar tl-row" role="group" aria-label={t.tl_title}>
        <Picker className="tl-select" label={t.tl_title} value={st.lang} disabled={busy} highlight={on}
          options={['', ...LANGS].map((code) => ({ value: code, label: code ? t.tl_names[code] : t.tl_off }))} onChange={choose} />
        {!on && <span className="tl-state tl-row-off">{t.tl_row_off}</span>}
        {pauseBtn}{resumeBtn}{wholeBtn}
        <button type="button" className="meta-status-btn subtle tl-settings-btn" aria-label={t.tl_settings} onClick={() => openSettings('lang')}><IconSettings />{t.tl_settings_short}</button>
        {on && (progress || runLine || picLine || errorLine || waitLine) && <div className="tl-row-status">{status}</div>}
        {alerts.length > 0 && (
          <div className="tl-alerts">
            {alerts.map(([section, text, bad]) => (
              <button key={text} type="button" className={`tl-alert${bad ? ' bad' : ''}`} onClick={() => openSettings(section)}>{text}</button>
            ))}
          </div>
        )}
      </div>

      {/* «Настройки перевода»: разделы слева, как в «Настройках» библиотеки (вариант А). Своим компонентом: монтируется
          на каждое открытие — анимация закрытия и слой Escape начинаются заново */}
      {open && (
        <TranslateWindow
          game={game} t={t} lang={lang} notify={notify} st={st} setSt={setSt} busy={busy} base={base} pics={pics}
          initial={section} autoCheck={autoCheck} check={check} running={running} on={on}
          status={status} mixed={mixed} pauseBtn={pauseBtn} resumeBtn={resumeBtn} wholeBtn={wholeBtn} play={play}
          choose={choose} redo={redo} screenGo={screenGo} redoWhole={redoWhole} redoEngine={redoEngine} runCheck={runCheck} runFix={runFix} redoChecked={redoChecked} onFile={onFile}
          onClose={() => { setOpen(false); setAutoCheck(0); }}
        />
      )}
    </>
  );
};

// Окно «Настройки перевода» (TranslateBar → «Настройки» или плашка «что требует внимания»): разделы слева, как в
// «Настройках» библиотеки. Состояние перевода и действия — у TranslateBar; здесь — раздел и само окно. Службы картинок нет
// (pics === null) — нет и раздела «Текст на картинках»
const TranslateWindow = ({
  game, t, lang, notify, st, setSt, busy, base, pics, initial, autoCheck, check, running, on,
  status, mixed, pauseBtn, resumeBtn, wholeBtn, play, choose, redo, screenGo, redoWhole, redoEngine, runCheck, runFix, redoChecked, onFile, onClose,
}) => {
  const [section, setSection] = useState(initial);
  const windowRef = useRef(null);
  const fileRef = useRef(null);
  const [closing, close] = useClosing(onClose);
  useLayer(windowRef, close);
  const engineName = (id) => nameOf(id, st, t);
  return createPortal(
        <div className={`modal-overlay active pop${closing ? ' closing' : ''}`} onClick={close}>
          <div ref={windowRef} className="stats-content settings-content tl-window" role="dialog" aria-modal="true" aria-labelledby="tl-window-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="modal-actions-top"><button type="button" className="modal-close" aria-label={t.close} data-tip={t.close} onClick={close}><IconClose /></button></div>
            <h2 id="tl-window-title" className="stats-title settings-title">{t.tl_settings_title}<span className="tl-window-game">{game.displayTitle || game.title}</span></h2>
            <div className="settings-body">
              <nav className="settings-tabs" role="tablist" aria-orientation="vertical">
                {SECTIONS.filter((key) => (key !== 'pics' || pics !== null) && (key !== 'screen' || st.screen > 0 || section === 'screen')).map((key) => (
                  <button key={key} type="button" role="tab" aria-selected={section === key} className={`settings-tab${section === key ? ' active' : ''}`} onClick={() => setSection(key)}>
                    {t.tl_sections[key]}{key === 'pics' && pics?.review > 0 ? ` ${pics.review}` : ''}
                  </button>
                ))}
              </nav>
              <div className="settings-panel tl-panel" role="tabpanel">
                {section === 'lang' && (
                  <section className="set-section">
                    <div className="tl-langs" role="radiogroup" aria-label={t.tl_title}>
                      {['', ...LANGS].map((code) => (
                        <button key={code || 'off'} type="button" role="radio" aria-checked={st.lang === code} disabled={busy}
                          className={`chip${st.lang === code ? ' active' : ''}`} onClick={() => st.lang !== code && choose(code)}>
                          {code ? t.tl_names[code] : t.tl_off}
                        </button>
                      ))}
                    </div>
                    {status}
                    {on && st.failed > 0 && <span className="tl-state">{t.tl_failed(st.failed)}</span>}
                    {on && mixed.length > 0 && (
                      <span className="tl-state tl-mixed">{t.tl_mixed(mixed.map(engineName))}{st.namesFixed > 0 ? ` ${t.tl_names_fixed(st.namesFixed)}` : ''}</span>
                    )}
                    {on && (
                      <div className="tl-actions">
                        {pauseBtn}{resumeBtn}{wholeBtn}
                        {!running && st.done > 0 && <button type="button" className="meta-status-btn" disabled={busy} data-tip={t.tl_redo_hint} onClick={() => redo()}>{t.tl_redo}</button>}
                        {!running && st.legacy > 0 && <button type="button" className="meta-status-btn" disabled={busy} data-tip={t.tl_whole_hint} onClick={redoWhole}>{t.tl_whole}</button>}
                        {!running && mixed.map((e) => (
                          <button key={e} type="button" className="meta-status-btn" disabled={busy} data-tip={t.tl_engine_redo_hint(engineName(e), engineName('deepl'))} onClick={() => redoEngine(e)}>{t.tl_engine_redo(engineName(e))}</button>
                        ))}
                      </div>
                    )}
                    {/* После включения перевода игра присылала ошибки — предупредить и предложить играть без перевода */}
                    {on && st.gameErrors?.length > 0 && (
                      <div className="tl-warn" role="alert">
                        <span>{t.chk_errors_after}</span>
                        <ul className="tl-check-list">
                          {st.gameErrors.map((x, i) => <li key={i}><span className="tl-check-text">{[x.message, x.source].filter(Boolean).join(' — ')}</span></li>)}
                        </ul>
                        <button type="button" className="meta-status-btn" disabled={busy} onClick={() => choose('')}>{t.chk_turn_off}</button>
                      </div>
                    )}
                    {on && st.done > 0 && <span className="tl-note">{t.tl_redo_words}</span>}
                    <span className="tl-note">{t.tl_note}</span>
                  </section>
                )}
                {/* Места и условия «Кто есть кто» — своей группой на языке интерфейса: она есть и без перевода игры (тогда только она). Правка
                    легла — вкладка «Кто есть кто» окна игры перечитывает список (wordsChanged) */}
                {section === 'words' && (
                  <section className="set-section">
                    {!on || st.done === 0 ? (
                      <>
                        <p className="set-hint">{t.tl_words_game_later}</p>
                        <WordsPanel base="" whoBase={peopleApi(game.id, '/words')} whoLang={t.lang_id} whoNamed={on && st.lang !== t.lang_id} t={t} notify={notify} busy={busy} onSaved={() => wordsChanged(game.id)} />
                      </>
                    ) : <WordsPanel base={base} whoBase={peopleApi(game.id, '/words')} whoLang={t.lang_id} whoNamed={st.lang !== t.lang_id} t={t} notify={notify} busy={busy || running} onRedo={redo} onSaved={() => wordsChanged(game.id)} />}
                  </section>
                )}
                {section === 'check' && (
                  <section className="set-section">
                    <p className="set-hint">{t.tl_check_hint}</p>
                    {/* По ходу игры проверяется только переведённое: локации, где игрок не был, — в оригинале, и это не ошибка */}
                    {on && play && <p className="set-hint">{t.tl_check_play_note}</p>}
                    {!on || st.done === 0 ? <p className="set-hint">{t.tl_needs_done}</p> : (
                      <>
                        <div className="tl-actions"><button type="button" className="meta-status-btn" disabled={busy || running} onClick={runCheck}>{t.tl_check}</button></div>
                        {check && <CheckResult check={check} t={t} busy={busy} running={running} onFix={runFix} onRedo={redoChecked} />}
                      </>
                    )}
                  </section>
                )}
                {section === 'screen' && (
                  <section className="set-section">
                    <p className="set-hint">{t.tl_screen_hint}</p>
                    <ScreenPanel base={base} t={t} busy={busy || running} onGo={screenGo} onCount={(n) => setSt((x) => ({ ...x, screen: n }))} />
                  </section>
                )}
                {section === 'lines' && (
                  <section className="set-section">
                    <p className="set-hint">{t.tl_lines_hint}</p>
                    {!on || st.done === 0 ? <p className="set-hint">{t.tl_needs_done}</p>
                      : <LinesPanel base={base} t={t} busy={busy || running} onRedo={redo} />}
                  </section>
                )}
                {section === 'pics' && (
                  <section className="set-section">
                    <p className="set-hint">{t.tl_pics_hint}</p>
                    <PicturesPanel game={game} t={t} notify={notify} engine={engineName(st.engines?.[0])} on={on} />
                  </section>
                )}
                {/* Проверка в игре — смонтирована, пока окно открыто: смена раздела её не обрывает (рамка с игрой живёт
                    в GameCheck). Закрыть окно — проверка прервётся, об этом говорит подсказка */}
                <section className="set-section" hidden={section !== 'game'}>
                  <p className="set-hint">{t.tl_game_hint}</p>
                  {!on || st.done === 0 ? <p className="set-hint">{t.tl_needs_done}</p>
                    : <GameCheck game={game} t={t} lang={lang} last={st.check} auto={autoCheck} onSaved={setSt} />}
                </section>
                {section === 'file' && (
                  <section className="set-section">
                    <p className="set-hint">{t.tl_file_hint}</p>
                    <div className="tl-actions">
                      <button type="button" className="meta-status-btn" disabled={busy || !on} data-tip={t.tl_import_hint} onClick={() => fileRef.current?.click()}>{t.tl_import}</button>
                      {on && st.done > 0 && <a className="meta-status-btn subtle" href={`${base}/export`} download data-tip={t.tl_export_hint}>{t.tl_export}</a>}
                    </div>
                    {!on && <p className="set-hint">{t.tl_file_need_lang}</p>}
                    <input ref={fileRef} type="file" accept=".json,.csv,.txt,application/json,text/csv,text/plain" hidden onChange={onFile} />
                  </section>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body,
  );
};

// «На экране»: слова, что игра нарисовала в оригинале и прислала серверу (services/translate.js, screenAdd). Отметить —
// «Перевести выбранное» (цена в вопросе, onGo) или «Не переводить» (строка уходит из списка насовсем)
const ScreenPanel = ({ base, t, busy, onGo, onCount }) => {
  const [list, setList] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  useEffect(() => {
    let alive = true;
    send(`${base}/screen`).then((d) => { if (alive) setList(d.lines || []); }).catch(() => { if (alive) setList([]); });
    return () => { alive = false; };
  }, [base]);
  const toggle = (src) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(src)) next.delete(src); else next.add(src);
    return next;
  });
  const go = async () => {
    if (!(await onGo([...picked]))) return;
    setPicked(new Set());
    // Принятые уходят из списка; число в плашке — из ответа сервера (onGo обновил состояние)
    try { setList((await send(`${base}/screen`)).lines || []); } catch { /* список остался как был */ }
  };
  const skip = async () => {
    try {
      const d = await post(`${base}/screen/skip`, { lines: [...picked] });
      setList(d.lines || []);
      onCount(d.lines?.length || 0);
      setPicked(new Set());
    } catch { /* список остался как был */ }
  };
  if (!list) return null;
  if (!list.length) return <p className="set-hint">{t.tl_screen_empty}</p>;
  const all = list.every((x) => picked.has(x.src));
  return (
    <div className="tl-lines">
      <span className="tl-state">{t.tl_screen_found(list.length)}</span>
      <div className="tl-lines-actions">
        <label className="tl-lines-all">
          <input type="checkbox" className="sq-check" checked={all} onChange={() => setPicked(all ? new Set() : new Set(list.map((x) => x.src)))} />
          {t.tl_lines_all}
        </label>
        <button type="button" className="meta-status-btn" disabled={busy || !picked.size} onClick={go}>{t.tl_screen_go_btn(picked.size)}</button>
        <button type="button" className="meta-status-btn subtle" disabled={busy || !picked.size} onClick={skip}>{t.tl_screen_skip(picked.size)}</button>
      </div>
      <ul className="tl-check-list">
        {list.map((x) => (
          <li key={x.src} className="tl-lines-item">
            <label>
              <input type="checkbox" className="sq-check" checked={picked.has(x.src)} onChange={() => toggle(x.src)} />
              <span className="tl-check-src" lang="ja">{x.src}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
};

// «Найти строки»: поиск по оригиналу и переводу («Сэйбел»), отметить — перевести заново только их
const LinesPanel = ({ base, t, busy, onRedo }) => {
  const L = t.tl_line;
  const [q, setQ] = useState('');
  // Правка строки: src строки, текст в поле и подсказка, если сервер отказал
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  const [editError, setEditError] = useState('');
  const [saving, setSaving] = useState(false);
  const [res, setRes] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [loading, setLoading] = useState(false);
  const search = async (e) => {
    e?.preventDefault();
    setLoading(true);
    try {
      const d = await send(`${base}/lines?q=${encodeURIComponent(q.trim())}`);
      setRes(d);
      setPicked(new Set());
    } catch {
      setRes({ total: 0, items: [], error: true });
    } finally {
      setLoading(false);
    }
  };
  const toggle = (src) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(src)) next.delete(src); else next.add(src);
    return next;
  });
  const startEdit = (x) => { setEditing(x.src); setDraft(x.text); setEditError(''); };
  const saveEdit = async () => {
    setSaving(true);
    setEditError('');
    try {
      await post(`${base}/line`, { src: editing, text: draft });
      // Правленая строка — свой перевод: заново её не переводят
      setRes((r) => ({ ...r, items: r.items.map((x) => (x.src === editing ? { ...x, text: draft, origin: 'import' } : x)) }));
      setPicked((prev) => { const next = new Set(prev); next.delete(editing); return next; });
      setEditing(null);
    } catch (e) {
      setEditError(e.reason === 'tl-codes' ? L.codes : errorText(t, e));
    } finally {
      setSaving(false);
    }
  };
  // Свой перевод из файла и стандартные слова заново не переводятся — их не отметить
  const machine = (res?.items || []).filter((x) => x.origin === 'machine' || x.origin === 'failed' || x.origin === 'lines');
  const all = machine.length > 0 && machine.every((x) => picked.has(x.src));
  return (
    <div className="tl-lines">
      <form className="tl-lines-search" onSubmit={search}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.tl_lines_placeholder} aria-label={t.tl_lines_placeholder} />
        <button type="submit" className="meta-status-btn" disabled={loading}>{t.tl_lines_find}</button>
      </form>
      {res && (
        <>
          <span className="tl-state">{res.error ? t.tl_lines_error : t.tl_lines_found(res.total, res.items.length)}</span>
          {res.items.length > 0 && (
            <>
              <div className="tl-lines-actions">
                <label className="tl-lines-all">
                  <input type="checkbox" className="sq-check" checked={all} disabled={!machine.length}
                    onChange={() => setPicked(all ? new Set() : new Set(machine.map((x) => x.src)))} />
                  {t.tl_lines_all}
                </label>
                <button type="button" className="meta-status-btn" disabled={busy || !picked.size} onClick={() => onRedo([...picked])}>{t.tl_lines_redo(picked.size)}</button>
              </div>
              <ul className="tl-check-list">
                {res.items.map((x) => {
                  const own = x.origin === 'import' || x.origin === 'glossary' || x.origin === 'word';
                  return (
                    <li key={x.src} className="tl-lines-item">
                      <label>
                        <input type="checkbox" className="sq-check" checked={picked.has(x.src)} disabled={own} onChange={() => toggle(x.src)} />
                        <span className="tl-check-src" lang="ja">{x.src}</span>
                      </label>
                      {editing === x.src ? (
                        <div className="tl-line-edit">
                          <textarea value={draft} rows={2} maxLength={5000} aria-label={L.field} autoFocus onChange={(e) => setDraft(e.target.value)} />
                          {editError && <span className="tl-error" role="alert">{editError}</span>}
                          <div className="tl-actions">
                            <button type="button" className="save-btn" disabled={saving || !draft.trim() || draft === x.text} onClick={saveEdit}>{saving ? t.saving : L.save}</button>
                            <button type="button" className="meta-status-btn subtle" disabled={saving} onClick={() => setEditing(null)}>{L.cancel}</button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <span className="tl-check-text">{x.text}</span>
                          <span className="tl-line-meta">
                            {(own || x.origin === 'lines') && <span className="tl-check-kind">{t.tl_lines_own[x.origin]}</span>}
                            <button type="button" className="tl-wb-link" disabled={busy} onClick={() => startEdit(x)}>{L.edit}</button>
                          </span>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
};

// Виды проверки, которые «Исправить» не чинит, а чинит новый перевод строки: слово осталось латиницей (сервер:
// utils/tlcheck.js, latin)
const REDO_KINDS = ['latin'];

// Итог проверки: сколько мест какого вида и сами места — оригинал и перевод. Слипание — «Исправить» (бесплатно), строки
// из REDO_KINDS — «Перевести заново» с ценой (onRedo — как у «Строк»)
const CheckResult = ({ check, t, busy, running, onFix, onRedo }) => {
  const total = Object.values(check.counts).reduce((a, n) => a + n, 0);
  if (!total) return <span className="tl-state tl-check-ok">{t.tl_check_ok}</span>;
  const again = [...new Set(check.issues.filter((x) => REDO_KINDS.includes(x.kind)).map((x) => x.src))];
  return (
    <div className="tl-check">
      <div className="tl-check-head">
        <span className="tl-state">{t.tl_check_found(total)}: {Object.entries(check.counts).map(([k, n]) => `${t.tl_check_kinds[k] || k} — ${n}`).join(', ')}</span>
        {(check.fixable > 0 || again.length > 0) && (
          <div className="tl-actions">
            {check.fixable > 0 && <button type="button" className="meta-status-btn" disabled={busy} onClick={onFix}>{t.tl_check_fix(check.fixable)}</button>}
            {again.length > 0 && <button type="button" className="meta-status-btn subtle" disabled={busy || running} onClick={() => onRedo(again)}>{t.tl_check_redo(again.length)}</button>}
          </div>
        )}
      </div>
      <ul className="tl-check-list">
        {check.issues.slice(0, SHOWN).map((x) => (
          <li key={`${x.kind}\n${x.src}`}>
            <span className="tl-check-kind">{t.tl_check_kinds[x.kind] || x.kind}</span>
            <span className="tl-check-src" lang="ja">{x.src}</span>
            <span className="tl-check-text">{x.fix || x.text}</span>
          </li>
        ))}
      </ul>
      {total > SHOWN && <span className="tl-note">{t.tl_check_more(total - SHOWN)}</span>}
      <span className="tl-note">{t.tl_check_note}</span>
    </div>
  );
};

export default TranslateBar;

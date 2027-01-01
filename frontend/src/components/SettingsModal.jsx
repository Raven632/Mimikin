import NotShown from './NotShown';
import PrivacySettings from './PrivacySettings';
import TasteSettings from './TasteSettings';
import { FRAME_PICKS } from '../framePicks';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLayer } from '../layers';
import { useClosing } from '../useClosing';
import { confirmDialog } from '../confirm';
import { errorText, httpError, passWhy, reasonText, serverWords } from '../apiError';
import AccountsPanel from './AccountsPanel';
import ProfileEditor from './ProfileEditor';
import { isOwner } from '../me';
import TelegramPanel from './TelegramPanel';
import { getCoverUrl } from '../coverUrl';
import { timeAgo } from '../formatAgo';
import { copyText } from '../copyText';
import { fmtSize } from '../formatUnits';
import StateView from './StateView';
import BrandMark from './BrandMark';
import { IconArchive, IconBan, IconBell, IconChevronLeft, IconChevronRight, IconClose, IconExternal, IconEyeLine, IconHeart, IconImage, IconInfo, IconJournal,
  IconKeyboard, IconLockLine, IconPeople, IconPlayTogether, IconPlug, IconQueue, IconRefresh, IconSearch, IconServer, IconSignal, IconSpark, IconTranslate, IconTrash, IconTune,
  IconYou, IconTasteFrame, IconTogether } from './icons';
import LeadHint from './LeadHint';
import { usePrivacy } from '../privacy';
import { SETTINGS_ALIAS, buildSettingsIndex, markRange, searchSettings, settingsOpening, tabName } from '../settingsSearch';
import PersonMark from './PersonMark';
import Picker from './Picker';
import { saveFavoriteTags, useFavoriteTags } from '../favoriteTags';
import { loadKnownLangs, saveKnownLangs, useKnownLangs } from '../knownLangs';
import KnownLangsPicker from './KnownLangsPicker';
import HelpTitle, { HelpMark } from './Help';
import { useHelp } from '../useHelp';
import ServerJournal from './ServerJournal';
import BackgroundJobs from './BackgroundJobs';
import Toggle from './SetToggle';
import RigLibs from './RigLibs';
import { undoAdd, undoRemove } from '../blockedUndo';
import PictureQueue from './PictureQueue';
import { etaText, useQueue } from '../pictureQueue';
import { previewOn, setPreviewOn } from '../coverPreview';
import { calmChosen, setCalm } from '../motion';
import { readGalleryWork, writeGalleryWork } from '../galleryView';
import { clearStored, storedBytes } from '../galleryWork/index.js';
import { ghostsDevice, ghostsMine, setGhosts } from '../ghosts';
import { useOthers } from '../others';
import OthersSettings from './OthersSettings';
import { exitNoteOn, setExitNoteOn } from '../recap';
import LlmSpend from './LlmSpend';
import useDone from '../useDone';
import DoneMark from './DoneMark';
import BackupCopies, { RestoreResult } from './BackupCopies';
import { saveResponse } from '../saveFile';
import { KEY as COACH_KEY, SESSION as COACH_SESSION } from './Coach';
import { KNOWN as HELP_KEY } from './HelpLine';
import Reveal from './Reveal';
import PathCheck from './PathCheck';
import { coreSourceUrl } from '../gameOrigin';

const LANGS = [['ru', 'Русский'], ['en', 'English'], ['de', 'Deutsch']];
const MIN_PASS = 4; // как проверяет сервер (api/src/routes/auth.js)
const REPO = 'https://github.com/Raven632/Mimikin';
// Как подключить то, что задаётся на сервере (.env, docker compose, порты): README на языке человека, а не абзац в окне
const README = { ru: 'README.ru.md', de: 'README.de.md' };
const HOW = {
  together: { en: 'play-together', ru: 'играть-вместе', de: 'zusammen-spielen' },
  nearby: { en: 'optional-services-next-to-the-library', ru: 'необязательные-службы-рядом-с-библиотекой', de: 'optionale-dienste-neben-der-bibliothek' },
  backup: { en: '-backup-and-restore', ru: '-резервные-копии-и-восстановление', de: '-sicherung-und-wiederherstellung' },
  update: { en: '-updating', ru: '-обновление', de: '-aktualisieren' },
};
const howUrl = (lang, part) => `${REPO}/blob/main/${README[lang] || 'README.md'}#${HOW[part][lang] || HOW[part].en}`;

async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);
  return data;
}

// Заголовок раскрывающегося блока со своей стрелкой: стандартный треугольник браузера в чёрно-золотом окне выбивался
const Summary = ({ children }) => <summary><span className="set-sum-chev" aria-hidden="true"><IconChevronRight /></span>{children}</summary>;
const HowLink = ({ t, lang, part }) => <a className="set-ext" href={howUrl(lang, part)} target="_blank" rel="noopener noreferrer">{t.set_how} <IconExternal /></a>;

// Любимые теги: выбор из тегов игр библиотеки (tags приходят из App.jsx). Отметка «♥» у игр с этими
// тегами в окне игры, и они идут первыми в списке тегов
const FavoriteTags = ({ t, showToast, tags: all }) => {
  const favorites = useFavoriteTags();
  const [busy, setBusy] = useState(false);
  const save = async (next) => {
    setBusy(true);
    try { await saveFavoriteTags(next); } catch (err) { showToast?.(errorText(t, err), 'error'); } finally { setBusy(false); }
  };
  const options = [
    { value: 'all', label: t.fav_add },
    ...[...new Set(all)].filter((x) => !favorites.includes(x)).sort().map((x) => ({ value: x, label: x })),
  ];
  return (
    <section className="set-section" data-section="favorites">
      <HelpTitle t={t} title={t.fav_title} hint={t.fav_hint} />
      {favorites.length > 0 && (
        <div className="filter-chips fav-chips">
          {favorites.map((tag) => (
            <button key={tag} type="button" className="chip active" disabled={busy} data-tip={t.cat_tag_remove(tag)}
              onClick={() => save(favorites.filter((x) => x !== tag))}><IconHeart /> {tag} <IconClose /></button>
          ))}
        </div>
      )}
      {favorites.length < 20 && (
        <Picker options={options} value="all" onChange={(tag) => { if (tag !== 'all') save([...favorites, tag]); }} label={t.fav_add} className="fav-add"
          searchable searchPlaceholder={t.cat_tag_search} emptyText={t.cat_tag_none} />
      )}
    </section>
  );
};

// Языки, которые я знаю: игры на них окно игры не предлагает переводить
// «Не предлагать»: тост с отменой живёт секунды, поэтому вернуть скрытое можно и здесь. Нечего возвращать — раздела нет
const DismissedPicks = ({ t, showToast }) => {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch('/api/recommend/dismissed').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setCount(d.count); }, () => {});
    return () => { alive = false; };
  }, []);
  if (!count) return null;
  const reset = async () => {
    try {
      const res = await fetch('/api/recommend/dismissed', { method: 'DELETE' });
      if (!res.ok) throw await httpError(res);
      setCount(0);
      showToast?.(t.pick_restored, 'success');
    } catch (err) { showToast?.(errorText(t, err), 'error'); }
  };
  return (
    <section className="set-section" data-section="dismissed-picks">
      <HelpTitle t={t} title={t.pick_hidden_title} hint={t.pick_hidden_hint} />
      <p className="set-hint">{t.pick_hidden_count(count)}</p>
      <button type="button" className="meta-status-btn" onClick={reset}>{t.pick_restore}</button>
    </section>
  );
};

// «Запретные темы» (api: utils/blockedTags.js) — один свёрнутый блок «Всегда запрещено». Внутри первой группой «Ваши» — список владельца
// (секрет «blocked»), только добавляет; ниже встроенное, его только читают (GET /api/settings/blocked/builtin) — решение владельца от
// 06.12. Отдельного заголовка и второго поля ввода на странице больше нет: обычное «не хочу видеть» — это «Не показывать» над ним, а
// запрет для всех людей нужен редко. Список задан в .env (BLOCKED_TAGS) — он главнее: здесь его видно, но не поменять. Лимиты — те же, что у сервера (OWNER_MAX, OWNER_LEN); сервер всё равно проверяет сам. Сохраняем весь список через
// прежний маршрут: «отменить» возвращает только свою запись к списку, что на сервере сейчас (blockedUndo.js), а не снимок
const BLK_MAX = 500;
const BLK_LEN = 80;
const BLK_CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
// Запись годится, если в ней есть слово хотя бы из двух букв или цифр (иероглифу хватает одного знака): «a» закрыло бы пол-библиотеки
const blkWordOk = (x) => BLK_CJK.test(x) || x.toLowerCase().split(/[\s_:-]+/).some((w) => (w.match(/[\p{L}\p{N}]/gu) || []).length >= 2);

// Свёрнуто одной строкой: сколько ваших и встроенных (слова и скрытые вместе). Внутри — первой группой свои (own — их число,
// children — чипы и поле), ниже группы встроенных табличек, у каждой тихая строка, где она действует
const BlockedAlways = ({ t, builtin, own, children }) => {
  const where = (list) => list.map((k) => t[`blk_w_${k}`]).join(', ');
  const total = builtin.groups.reduce((n, g) => n + g.words.length, 0) + builtin.hidden;
  return (
    <details className="set-terms blk-always">
      <summary>
        <span className="set-sum-chev" aria-hidden="true"><IconChevronRight /></span>
        <span className="blk-sum-ico"><IconLockLine /></span>
        <span className="blk-sum-text"><span className="blk-sum-name">{t.blk_always}</span><span className="blk-sum-n">{t.blk_always_sum(own, total)}</span></span>
      </summary>
      <div className="blk-groups">
        {children}
        {builtin.groups.map((g) => {
          return (
            <div className="blk-group" key={g.id}>
              <h5 className="blk-group-head">{t[`blk_g_${g.id}`]}<span className="blk-where">{t[`blk_gw_${g.id}`]}</span></h5>
              <div className="blk-plates">
                {g.words.map((x) => <span key={x.w} className={`blk-lock${BLK_CJK.test(x.w) ? ' blk-ja' : ''}`} data-tip={where(x.where)}>{x.w}</span>)}
              </div>
            </div>
          );
        })}
        {builtin.hidden > 0 && (
          <div className="blk-hidden">
            <p>{t.blk_hidden(builtin.hidden)}</p>
            <p className="blk-where">{t.blk_hidden_hint}</p>
          </div>
        )}
      </div>
    </details>
  );
};

const linesOf = (blocked) => (blocked?.list ? blocked.list.split('\n').filter(Boolean) : []);

const BlockedList = ({ t, showToast }) => {
  const [cur, setCur] = useState(null);
  const [builtin, setBuiltin] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  // Не загрузилось — не вечное «…», а ошибка с «Ещё раз», как у других загрузок (OthersSettings)
  const load = () => {
    const get = (url) => fetch(url).then((r) => (r.ok ? r.json() : null));
    Promise.all([get('/api/settings'), get('/api/settings/blocked/builtin')]).then(([d, b]) => {
      if (!alive.current) return;
      if (d?.blocked && b) { setCur(d.blocked); setBuiltin(b); } else setFailed(true);
    }).catch(() => { if (alive.current) setFailed(true); });
  };
  useEffect(() => {
    alive.current = true;
    load();
    // Отмена из тоста прошлого окна настроек сохранила список — это окно показывает его, а не свой старый
    const changed = (e) => { if (alive.current && e.detail) setCur(e.detail); };
    window.addEventListener('rpg-blocked-changed', changed);
    return () => { alive.current = false; window.removeEventListener('rpg-blocked-changed', changed); };
  }, []);
  const entries = linesOf(cur);
  const also = new Set(cur?.also || []);
  // Весь список целиком: сервер сам убирает повторы и приводит записи к виду; true — сохранилось
  const save = async (list) => {
    setBusy(true);
    try {
      const next = await post('/api/settings/blocked', { key: list.join('\n') });
      if (alive.current) setCur(next.blocked);
      window.dispatchEvent(new CustomEvent('rpg-blocked-changed', { detail: next.blocked }));
      return true;
    } catch (err) {
      const msg = errorText(t, err, { byStatus: { 400: t.blk_bad }, offline: t.srv_lost });
      // Окно настроек уже закрыто (отмена из тоста): строки под полем нет — сообщаем тостом, чтобы неудача не пропала
      if (alive.current) setError(msg); else showToast?.(msg, 'error');
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  // «Отменить» живёт дольше действия и даже дольше окна настроек: после «A», «B» или после повторного открытия
  // снимок списка устарел бы и стёр бы чужие записи. Перед отменой берём список с сервера и меняем в нём только своё
  const undo = async (change) => {
    const d = await fetch('/api/settings').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!d?.blocked) { showToast?.(t.srv_lost, 'error'); return; }
    await save(change(linesOf(d.blocked)));
  };
  const add = async (e) => {
    e.preventDefault();
    setError('');
    const have = new Set(entries.map((x) => x.toLowerCase()));
    const fresh = [];
    for (const x of text.split(/[\r\n,]+/).map((y) => y.trim()).filter(Boolean)) {
      if (x.length > BLK_LEN) return setError(t.blk_long);
      if (!blkWordOk(x)) return setError(t.blk_word_bad);
      if (!have.has(x.toLowerCase())) { have.add(x.toLowerCase()); fresh.push(x); }
    }
    if (!fresh.length) { setText(''); return undefined; }
    if (entries.length + fresh.length > BLK_MAX) return setError(t.blk_limit);
    if (!(await save([...entries, ...fresh]))) return undefined;
    setText('');
    showToast?.(t.blk_added(fresh), 'success', { label: t.undo, onClick: () => undo((list) => undoAdd(list, fresh)) });
    return undefined;
  };
  const remove = async (word) => {
    setError('');
    if (await save(entries.filter((x) => x !== word))) showToast?.(t.blk_removed(word), 'success', { label: t.undo, onClick: () => undo((list) => undoRemove(list, word)) });
  };
  return (
    <section className="set-section blk" data-section="blocked-list" data-secret="blocked">
      {!cur ? (failed ? <StateView kind="error" title={t.others.load_error} onRetry={() => { setFailed(false); load(); }} retryLabel={t.retry} /> : <StateView kind="loading" />) : (
        <BlockedAlways t={t} builtin={builtin} own={entries.length}>
          {/* «Ваши»: заголовок как у групп встроенного — где действует, тихо рядом; число из лимита — справа */}
          <div className="blk-group blk-part">
            <h5 className="blk-group-head">{t.blk_own}<span className="blk-where">{t.blk_own_where}</span><span className="blk-n">{t.blk_count(entries.length, BLK_MAX)}</span></h5>
            {entries.length > 0 && (
              <div className="filter-chips fav-chips hid-list blk-chips">
                {entries.map((w) => {
                  const dup = also.has(w);
                  const body = (
                    <>
                      <IconBan /> <span className="blk-word">{w}</span>{dup && <span className="blk-also">{t.blk_also}</span>}{!cur.fromEnv && <> <IconClose /></>}
                    </>
                  );
                  const cls = `chip active blk-own${dup ? ' blk-dup' : ''}${BLK_CJK.test(w) ? ' blk-ja' : ''}`;
                  return cur.fromEnv
                    ? <span key={w} className={cls}>{body}</span>
                    : <button key={w} type="button" className={cls} disabled={busy} aria-label={t.blk_remove(w)} data-tip={t.blk_remove(w)} onClick={() => remove(w)}>{body}</button>;
                })}
              </div>
            )}
            {cur.fromEnv ? <p className="blk-env"><IconLockLine /><span>{t.blk_env}</span></p> : (
              <>
                <form className="hid-add blk-add" onSubmit={add} noValidate>
                  <input type="text" className="set-terms-input" value={text} onChange={(e) => { setText(e.target.value); setError(''); }} placeholder={t.blk_ph} aria-label={t.blk_ph}
                    aria-invalid={!!error} autoComplete="off" spellCheck={false} autoCapitalize="none" />
                  <button type="submit" className="meta-status-btn" disabled={!text.trim() || busy}>{t.hidden_add}</button>
                </form>
                <div className="blk-error" role="alert" aria-live="assertive">{error}</div>
                {!error && <p className="set-hint">{t.blk_multi}</p>}
              </>
            )}
          </div>
        </BlockedAlways>
      )}
    </section>
  );
};

// Настройки ещё не пришли (info — null): ожидание, а если запрос упал — ошибка с «Ещё раз», не вечное «…».
// Грузит сам: общий запрос родителя тихий, и повторить его отсюда нечем
const InfoLoad = ({ t, setInfo }) => {
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch('/api/settings').then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!alive) return;
      if (d) setInfo(d); else setFailed(true);
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [round, setInfo]);
  return failed ? <StateView kind="error" title={t.others.load_error} onRetry={() => { setFailed(false); setRound((n) => n + 1); }} retryLabel={t.retry} /> : <StateView kind="loading" />;
};

const KnownLangs = ({ t, showToast }) => {
  const langs = useKnownLangs();
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadKnownLangs(); }, []);
  const save = async (next) => {
    setBusy(true);
    try { await saveKnownLangs(next); } catch (err) { showToast?.(errorText(t, err), 'error'); } finally { setBusy(false); }
  };
  return (
    <section className="set-section" data-section="known-langs">
      <HelpTitle t={t} title={t.kl_title} hint={t.kl_hint} />
      <KnownLangsPicker t={t} value={langs} onChange={save} disabled={busy} />
    </section>
  );
};

// Предпросмотр на обложке (coverPreview.js) — тоже выбор этого устройства. Он есть у каждого, не только у владельца
const CoverPreviewToggle = ({ t }) => {
  const [on, setOn] = useState(previewOn);
  return <Toggle checked={on} onChange={(v) => { setPreviewOn(v); setOn(v); }} label={t.set_preview} hint={t.set_preview_hint} t={t} />;
};

// «Меньше движения» — выбор этого устройства (motion.js, html.calm); системное «Уменьшить движение» действует и без него
const CalmToggle = ({ t }) => {
  const [on, setOn] = useState(calmChosen);
  return <Toggle checked={on} onChange={(v) => { setCalm(v); setOn(v); }} label={t.set_calm} hint={t.set_calm_hint} t={t} />;
};

// Кто готовит картинки галереи (galleryView.js, readGalleryWork): это устройство или сервер. Выбор устройства; новый действует
// со следующего открытого окна галереи. Само по себе решается по адресу (readGalleryWork), поэтому выбор — в «Для проверки»
const GalleryWorkChoice = ({ t }) => {
  const [mode, setMode] = useState(readGalleryWork);
  const pick = (m) => { writeGalleryWork(m); setMode(m); };
  return (
    <>
      <span className="set-label">{t.set_gallery_work}</span>
      <div className="set-choice" role="radiogroup" aria-label={t.set_gallery_work}>
        {[['device', t.set_gallery_work_device], ['server', t.set_gallery_work_server]].map(([m, label]) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} data-work={m}
            className={`set-choice-btn${mode === m ? ' active' : ''}`} onClick={() => pick(m)}>{label}</button>
        ))}
      </div>
      <p className="set-hint">{t.set_gallery_work_hint}</p>
    </>
  );
};

// «Видеть и свои устройства»: второе устройство того же человека призраком по умолчанию не показывается. Включается только
// поверх включённых призраков — без них строка тусклая
const GhostsMine = ({ t }) => {
  const { visible } = useOthers();
  const [mode, setMode] = useState(() => (ghostsMine() ? 'mine' : ghostsDevice() ? 'on' : ''));
  const pick = (v) => { const m = v ? 'mine' : 'on'; setGhosts(m); setMode(m); };
  return <Toggle checked={visible && mode === 'mine'} disabled={!visible || mode === ''} onChange={pick} label={t.set_ghosts_mine} hint={t.set_ghosts_mine_hint} />;
};

// «60 кадров в домашней сети» (together_fps60): настройка сервера, задаётся и в .env (TOGETHER_FPS60). Обычно её не трогают
const Fps60Toggle = ({ t, info, setInfo, showToast }) => {
  const fps = info?.options?.together_fps60;
  const [busy, setBusy] = useState(false);
  if (!fps) return null;
  const T = t.set_together;
  const toggle = async (on) => {
    setBusy(true);
    try { setInfo(await post('/api/settings/options', { name: 'together_fps60', value: on })); } catch (err) { showToast(errorText(t, err), 'error'); } finally { setBusy(false); }
  };
  return fps.fromEnv
    ? <p className="set-status ok"><span className="set-label">{T.fps60}</span> {t.set_option_env(fps.value ? t.set_row_state.files_on : t.set_row_state.files_off)}</p>
    : <Toggle checked={fps.value} onChange={toggle} busy={busy} label={T.fps60} hint={T.fps60_hint} />;
};

// «Для проверки» — в конце серверной части, свёрнуто: то, что нужно для проверки и тонкой настройки, а не каждый день
// (свои устройства призраками, кто готовит картинки галереи, 60 кадров). Сами по себе всё решается без них
const DevChecks = ({ t, info, setInfo, showToast }) => (
  <details className="set-terms set-checks" data-section="checks">
    <Summary>{t.set_checks}</Summary>
    <GhostsMine t={t} />
    <div className="set-checks-choice" data-section="gallery-work"><GalleryWorkChoice t={t} /></div>
    <Fps60Toggle t={t} info={info} setInfo={setInfo} showToast={showToast} />
  </details>
);

// Записки первого раза и сообщения у значков (Coach.jsx, HelpLine.jsx) помнят, что человек их уже видел, на этом устройстве.
// Здесь они возвращаются: стираем оба ключа, на сервер ничего не пишется
const HintsReset = ({ t, showToast }) => {
  const reset = () => {
    try { localStorage.removeItem(COACH_KEY); localStorage.removeItem(HELP_KEY); sessionStorage.removeItem(COACH_SESSION); } catch { /* без хранилища нечего возвращать */ }
    showToast?.(t.set_hints_done, 'success');
  };
  return (
    <div className="set-line">
      <span className="set-toggle-text"><span className="set-label">{t.set_hints}</span><span className="set-hint">{t.set_hints_hint}</span></span>
      <button type="button" className="meta-status-btn" onClick={reset}>{t.set_hints_show}</button>
    </div>
  );
};

// «Сохранено на устройстве: N МБ» и «Очистить» — картинки галереи, которые этот браузер держит у себя (galleryWork/store.js,
// IndexedDB; число — их собственный учёт размеров). Очистка берёт только их: они снова придут с сервера, поэтому без подтверждения.
// Сейвы, их очередь без сети, настройки и вход лежат в localStorage, куках и на адресе игр — их здесь нет. Кэш браузера (файлы и
// ядро RPG Maker XP/VX/VX Ace, картинки сервера) не считаем и не чистим: странице его размер не виден, а заголовок
// Clear-Site-Data: "cache" браузер слушает только по https и только для того же адреса — дома по http и для игр (свой порт) он
// ничего бы не сделал. Хранилища в браузере нет (null) — строки нет
const DeviceStore = ({ t }) => {
  // undefined — ещё считаем
  const [bytes, setBytes] = useState(undefined);
  const [busy, setBusy] = useState(false);
  // Итог очистки: { freed } или { failed: true }
  const [done, setDone] = useState(null);
  useEffect(() => {
    let live = true;
    storedBytes().then((n) => { if (live) setBytes(n); });
    return () => { live = false; };
  }, []);
  if (bytes === null) return null;
  const clear = async () => {
    setBusy(true);
    const before = bytes || 0;
    await clearStored();
    const after = (await storedBytes()) || 0;
    setBytes(after);
    // Другая вкладка могла успеть положить своё — освобождено то, на сколько стало меньше
    setDone(after < before ? { freed: before - after } : { failed: true });
    setBusy(false);
  };
  return (
    <section className="set-section" data-section="device-store">
      <div className="set-line set-stored-line">
        <span className="set-toggle-text">
          {/* Название отдельно от числа: по нему строку находит поиск настроек (textContent .set-label) */}
          <span className="set-stored"><span className="set-label">{t.set_stored}</span>: <span className="set-stored-n">{bytes === undefined ? '…' : fmtSize(bytes, t)}</span></span>
          <span className="set-hint">{t.set_stored_hint}</span>
          {done && <span className={`set-status${done.failed ? '' : ' ok'}`} role="status">{done.failed ? t.set_stored_failed : t.set_stored_freed(fmtSize(done.freed, t))}</span>}
        </span>
        <button type="button" className="meta-status-btn" onClick={clear} disabled={busy || !bytes}>{t.set_stored_clear}</button>
      </div>
    </section>
  );
};

// «Заметка на следующий раз» при выходе из игры (ExitNote) — своя у каждого и только на этом устройстве, как и «Больше не спрашивать»
const ExitNoteToggle = ({ t, me, children }) => {
  const who = me?.id || 'owner';
  const [on, setOn] = useState(() => exitNoteOn(who));
  return (
    <section className="set-section" data-section="exit-note">
      <h3 className="set-title">{t.set_groups.game}</h3>
      <Toggle checked={on} onChange={(v) => { setExitNoteOn(who, v); setOn(v); }} label={t.exit_note.setting} hint={t.exit_note.setting_hint} t={t} />
      {children}
    </section>
  );
};

// Разбор картинок для поиска и ленты (api/src/services/gallery.js, analysisStatus): что он делает, сколько стоит и где он
// сейчас. Человек должен видеть это до того, как сервер скачает 740 МБ и займёт память. Состояние спрашиваем, только пока
// оно может поменяться само; peek — без подготовки модели слов, которую окно поиска начинает при открытии. «Всё разобрано» — тоже,
// но редко: пришла новая игра, пока раздел открыт, — разбор начнётся снова, и строка с лентой должны это показать
const ANALYSIS_POLL = { downloading: 3000, analysing: 10000, waiting: 15000, done: 30000 };
const readAnalysis = () => fetch('/api/pictures/status?peek=1').then((r) => (r.ok ? r.json() : null)).then((d) => d?.analysis || null);

const PictureAnalysis = ({ t, lang, showToast }) => {
  // undefined — первый ответ ещё не пришёл (мимик на месте раздела, а не пустота, после которой вкладку сдвигает);
  // null — разбора на этом сервере нет, раздела тоже
  const [st, setSt] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const every = ANALYSIS_POLL[st?.state] || 0;
  // Очередь кадров под строкой состояния: опрос только пока раздел открыт и разбор идёт
  const queue = useQueue(st?.state === 'analysing');
  useEffect(() => {
    let alive = true;
    const load = () => readAnalysis().then((d) => { if (alive) setSt((s) => d || s || null); }, () => { if (alive) setSt((s) => s || null); });
    load();
    const timer = every ? setInterval(load, every) : null;
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [every]);
  if (st === undefined) return <section className="set-section" data-section="picture-analysis"><StateView kind="loading" /></section>;
  if (!st) return null;
  const S = t.set_pictures;
  const toggle = async (on) => {
    setBusy(true);
    try {
      await post('/api/settings/options', { name: 'picture_analysis', value: on });
      const d = await readAnalysis();
      if (d) setSt(d);
    } catch (err) { showToast?.(errorText(t, err), 'error'); } finally { setBusy(false); }
  };
  // Значение на экране — всегда то, что ответил сервер: не сохранилось — остаётся прежнее
  const setSpeed = async (speed) => {
    if (busy || speed === st.speed) return;
    setBusy(true);
    try {
      await post('/api/settings/options', { name: 'picture_speed', value: speed });
      // Сохранилось, а статус не прочитался: на экране всё равно новое, иначе при «всё разобрано» (опроса нет) так и висело бы старое
      const d = await readAnalysis().catch(() => null);
      setSt((s) => d || { ...s, speed });
    } catch (err) { showToast?.(errorText(t, err), 'error'); } finally { setBusy(false); }
  };
  const mb = (x) => Math.round(x / 1000000);
  const line = {
    off: st.small ? S.small : S.off,
    waiting: S.waiting,
    downloading: st.download ? S.downloading(mb(st.download.done), mb(st.download.total)) : S.starting,
    analysing: queue?.total ? S.analysing_left(queue.left.toLocaleString(lang), queue.total.toLocaleString(lang), etaText(S, queue.eta))
      : st.frames?.total ? S.analysing(st.frames.done.toLocaleString(lang), st.frames.total.toLocaleString(lang))
        : queue?.faces || st.faces ? S.faces : S.starting,
    done: S.done,
    failed: S.failed,
    unavailable: S.unavailable,
  }[st.state];
  return (
    <section className="set-section" data-section="picture-analysis">
      {st.state === 'unavailable'
        ? <HelpTitle t={t} title={S.title} hint={S.hint} />
        : <Toggle checked={st.on} onChange={toggle} busy={busy} label={S.title} hint={S.hint} t={t} />}
      <p className={`set-status${st.state === 'done' ? ' ok' : ''}`} role="status">{line}</p>
      {st.state === 'analysing' && queue && <PictureQueue t={t} lang={lang} q={queue} />}
      {st.speed && (
        <>
          <div className="set-choice" role="radiogroup" aria-label={S.speed}>
            {[['quiet', S.speed_quiet], ['fast', S.speed_fast]].map(([speed, label]) => (
              <button key={speed} type="button" role="radio" aria-checked={st.speed === speed}
                className={`set-choice-btn${st.speed === speed ? ' active' : ''}`} onClick={() => setSpeed(speed)}>{label}</button>
            ))}
          </div>
          <p className="set-hint">{S.speed_hint}</p>
        </>
      )}
    </section>
  );
};

// «Помощники разбора»: другие компьютеры, которые считают модели вместо сервера (api/src/routes/helper.js, маршруты владельца —
// /api/settings/helpers). Ключ сервер отдаёт один раз, при создании и при «Новой команде»: команда с ним живёт только в
// состоянии окна, после перезагрузки её уже не показать. Свою команду собираем здесь — адрес сервера человек знает лучше
// сервера (за nginx и Tailscale он видит не то же, что браузер)
const HELPER_POLL = 10000;
const localAddress = (url) => {
  try { return /^(localhost|127\.[\d.]+|\[?::1\]?)$/i.test(new URL(url).hostname); } catch { return false; }
};
const mdnsAddress = (url) => {
  try { return /\.local$/i.test(new URL(url).hostname); } catch { return false; }
};
// Команду собирает сервер (с адресом, который мы ему отдали при создании). Человек мог поправить адрес или образ в панели —
// подменяем их в готовой строке, остальное (видеокарта, том, tmpfs, «helper» у образа сервера) остаётся серверным
const helperCommand = ({ command, image }, url, own) => {
  let out = command.replace(/-e MIMIKIN_URL=\S+/, `-e MIMIKIN_URL=${url.trim()}`);
  if (own && image && out.endsWith(image)) out = out.slice(0, -image.length) + own;
  return out;
};

async function helperCall(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);
  return data;
}

const HelperRow = ({ t, lang, h, busy, onPause, onCommand, onRevoke, onRecall, onOutside }) => {
  const S = t.set_helpers;
  const state = h.state === 'nokey' ? S.restored
    : h.state === 'mismatch' ? S.differs
    : h.paused ? S.paused
    : h.state === 'old' ? S.old
    : h.state === 'online' ? S.online
    : h.lastSeen ? S.seen(timeAgo(h.lastSeen, lang)) : S.never;
  const skew = Math.abs(h.clockSkew || 0) > 60 ? Math.round(Math.abs(h.clockSkew) / 60) : 0;
  return (
    <li className="set-helper" data-helper={h.id}>
      <div className="set-helper-main">
        <span className="set-label">{h.name}</span>
        {h.device && <span className="set-hint">{h.device}</span>}
        <span className={`set-status${h.state === 'online' && !h.paused ? ' ok' : ''}`}>{state}</span>
        {h.rate != null && <span className="set-hint">{S.rate(h.rate.toLocaleString(lang))}</span>}
        {h.lastIp && <span className="set-hint">{S.last_ip(h.lastIp)}</span>}
        {skew > 0 && <span className="set-hint set-error">{S.clock(skew)}</span>}
        {h.compose && <span className={`set-hint${h.compose.on ? '' : ' set-error'}`} data-compose={h.compose.on ? 'on' : 'off'}>{h.compose.on ? S.compose_on : `${S.compose_off}${h.compose.reason ? `: ${S.compose_why[h.compose.reason] || h.compose.reason}` : ''}`}</span>}
        {h.tmpfs === false && <span className="set-hint set-error">{S.no_tmpfs}</span>}
      </div>
      <Toggle checked={!!h.outside} onChange={(v) => onOutside(h, v)} label={S.outside} hint={S.outside_hint} t={t} />
      <div className="set-helper-act">
        <button type="button" className="meta-status-btn" disabled={busy} onClick={() => onPause(h)}>{h.paused ? S.resume : S.pause}</button>
        <button type="button" className="meta-status-btn" disabled={busy} onClick={() => onCommand(h)}>{S.new_command}</button>
        <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={() => onRevoke(h)}>{S.revoke}</button>
        <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={() => onRecall(h)}>{S.recall}</button>
      </div>
    </li>
  );
};

const AnalysisHelpers = ({ t, lang, showToast }) => {
  const S = t.set_helpers;
  const [data, setData] = useState(undefined); // undefined — ждём первый ответ; null — на этом сервере помощников нет
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null); // { name, gpu } — окно «Подключить компьютер»
  const [fresh, setFresh] = useState(null); // { id, name, key, command, image } — команда с ключом, виден один раз
  const [url, setUrl] = useState(() => window.location.origin);
  const [image, setImage] = useState('');
  const load = () => fetch('/api/settings/helpers').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const count = data?.helpers?.length || 0;
  useEffect(() => {
    let alive = true;
    const run = () => load().then((d) => { if (alive) setData((s) => d || (s === undefined ? null : s)); });
    run();
    const timer = count ? setInterval(run, HELPER_POLL) : null;
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [count]);
  if (data === undefined) return <section className="set-section" data-section="helpers"><StateView kind="loading" /></section>;
  if (!data) return null;
  const list = data.helpers || [];
  const act = async (fn) => {
    setBusy(true);
    try { await fn(); const d = await load(); if (d) setData(d); } catch (err) { showToast?.(errorText(t, err), 'error'); } finally { setBusy(false); }
  };
  const openForm = () => { setFresh(null); setForm({ name: S.name_default(list.length + 1), gpu: true }); };
  const create = () => act(async () => {
    const r = await helperCall('POST', '/api/settings/helpers', { name: form.name.trim(), gpu: form.gpu, address: url.trim() });
    setFresh({ id: r.id, name: form.name.trim(), key: r.key, command: r.command, image: r.image });
    setForm(null);
  });
  const newCommand = async (h) => {
    if (!(await confirmDialog({ title: S.new_command, text: S.new_command_q, confirmLabel: S.new_command }))) return;
    act(async () => {
      const r = await helperCall('POST', `/api/settings/helpers/${h.id}/command`, { address: url.trim() });
      setForm(null);
      setFresh({ id: h.id, name: h.name, key: r.key, command: r.command, image: r.image });
    });
  };
  const outside = (h, v) => act(() => helperCall('POST', `/api/settings/helpers/${h.id}/outside`, { outside: v }));
  const pause = (h) => act(() => helperCall('POST', `/api/settings/helpers/${h.id}/pause`, { paused: !h.paused }));
  const revoke = async (h) => {
    if (!(await confirmDialog({ title: S.revoke, text: S.revoke_q(h.name), confirmLabel: S.revoke, danger: true }))) return;
    act(async () => {
      await helperCall('DELETE', `/api/settings/helpers/${h.id}`);
      if (fresh?.id === h.id) setFresh(null);
    });
  };
  // Отзыв ключа вместе с ответами: сервер снимает их фоном по всем играм и считает кадры заново
  const recall = async (h) => {
    if (!(await confirmDialog({ title: S.recall, text: S.recall_q(h.name), confirmLabel: S.recall, danger: true }))) return;
    act(async () => {
      await helperCall('POST', `/api/settings/helpers/${h.id}/recall`);
      if (fresh?.id === h.id) setFresh(null);
      showToast?.(S.recalled, 'info');
    });
  };
  // Образ: у готового сервера он известен (с точной версией), у собранного из исходников — поле
  const known = !!data.image?.fixed;
  const command = fresh ? helperCommand(fresh, url, known ? '' : image.trim()) : '';
  const copy = async () => showToast?.((await copyText(command)) ? S.copied : S.copy_failed, 'info');
  return (
    <section className="set-section" data-section="helpers">
      <HelpTitle t={t} title={S.title} hint={S.hint} />
      {list.length === 0 && !form && !fresh && <p className="set-hint">{S.none}</p>}
      {list.length > 0 && (
        <ul className="set-helpers">
          {list.map((h) => <HelperRow key={h.id} t={t} lang={lang} h={h} busy={busy} onPause={pause} onCommand={newCommand} onRevoke={revoke} onRecall={recall} onOutside={outside} />)}
        </ul>
      )}
      {form && (
        <form className="set-form" onSubmit={(e) => { e.preventDefault(); if (form.name.trim()) create(); }} noValidate>
          <label className="auth-field">
            <span className="auth-label">{S.name}</span>
            <input type="text" autoComplete="off" spellCheck={false} maxLength={60} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </label>
          <Toggle checked={form.gpu} onChange={(gpu) => setForm((f) => ({ ...f, gpu }))} label={form.gpu ? S.gpu : S.cpu} />
          <p className="set-hint set-privacy">{S.privacy}</p>
          <div className="set-row">
            <button type="submit" className="save-btn set-submit" disabled={busy || !form.name.trim()}>{S.create}</button>
            <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={() => setForm(null)}>{t.cancel}</button>
          </div>
        </form>
      )}
      {fresh && (
        <div className="set-form set-helper-cmd" role="group" aria-label={S.command}>
          <label className="auth-field">
            <span className="auth-label">{S.address}</span>
            <input type="text" inputMode="url" autoComplete="off" spellCheck={false} autoCapitalize="none" value={url} onChange={(e) => setUrl(e.target.value)} />
          </label>
          {localAddress(url) && <p className="set-hint set-error" role="alert">{S.address_local}</p>}
          {!localAddress(url) && mdnsAddress(url) && <p className="set-hint">{S.address_mdns}</p>}
          {!known && (
            <label className="auth-field">
              <span className="auth-label">{S.image}</span>
              <input type="text" autoComplete="off" spellCheck={false} autoCapitalize="none" value={image} placeholder={data.image?.name} onChange={(e) => setImage(e.target.value)} />
              <span className="set-hint">{S.image_hint}</span>
            </label>
          )}
          <div className="set-command">
            <code data-testid="helper-command">{command}</code>
            <button type="button" className="meta-status-btn" onClick={copy}>{S.copy}</button>
          </div>
          <p className="set-hint">{S.once}</p>
          <p className="set-hint">{S.need_win}</p>
          <p className="set-hint">{S.need_linux}</p>
          <div className="set-row">
            <button type="button" className="meta-status-btn" onClick={() => setFresh(null)}>{S.close}</button>
          </div>
        </div>
      )}
      {!form && !fresh && <button type="button" className="meta-status-btn" disabled={busy} onClick={openForm}>{S.add}</button>}
    </section>
  );
};

// «Вид и игра» — у каждого: это настройки его собственного экрана и устройства (язык, предпросмотр, заметка при выходе, клавиши);
// на сервер они не пишутся или пишутся только его же записью, поэтому человеку (не владельцу) доступны все. «Только на этом
// устройстве» — меткой у названия раздела (DEVICE_TABS), а не абзацем сверху
// «Языки, которые я знаю» — у владельца, сразу под языком сайта: оба про язык. Это настройка библиотеки (одна на всех), раньше
// она стояла в «Что показывать»
const LookTab = ({ t, lang, onLangChange, onShowKeys, me, owner, showToast }) => (
  <>
    <section className="set-section">
      <h3 className="set-title">{t.set_lang}</h3>
      <div className="set-choice" role="radiogroup" aria-label={t.set_lang}>
        {LANGS.map(([code, label]) => (
          <button key={code} type="button" role="radio" aria-checked={lang === code}
            className={`set-choice-btn${lang === code ? ' active' : ''}`} onClick={() => onLangChange(code)}>{label}</button>
        ))}
      </div>
    </section>
    {owner && <KnownLangs t={t} showToast={showToast} />}
    <section className="set-section">
      <h3 className="set-title">{t.set_groups.covers}</h3>
      <CoverPreviewToggle t={t} />
    </section>
    <section className="set-section">
      <h3 className="set-title">{t.set_groups.motion}</h3>
      <CalmToggle t={t} />
    </section>
    <ExitNoteToggle t={t} me={me}>
      {/* Окно с клавишами открывает и «?»; на телефоне и планшете без клавиатуры строки нет (.keys-only-desktop) */}
      {onShowKeys && (
        <div className="set-line keys-only-desktop">
          <span className="set-toggle-text"><span className="set-label">{t.keys_title}</span><span className="set-hint">{t.keys_hint}</span></span>
          <button type="button" className="meta-status-btn set-keys-btn" onClick={onShowKeys}><IconKeyboard />{t.keys_show}</button>
        </div>
      )}
    </ExitNoteToggle>
    <section className="set-section"><HintsReset t={t} showToast={showToast} /></section>
    <DeviceStore t={t} />
  </>
);

// «Замок и маскировка»: PIN, маска вкладки и «Прятать, когда ухожу со страницы» — выбор этого устройства (localStorage), поэтому у
// каждого, а не только у владельца. «Скрывать обложки» здесь больше нет: это тот же глаз в шапке и клавиша H
const LockTab = ({ t, showToast, me, onMe }) => <PrivacySettings t={t} me={me} onMe={onMe} showToast={showToast} />;

// Разделы, которые действуют только на этом устройстве: у их названия — тихая метка вместо абзаца на странице
const DEVICE_TABS = ['look', 'lock'];

// «Что показывать»: человеку — только «Не показывать» (и «Вкус ленты» частью ниже, SettingsModal); запретное для всех, любимые
// теги и скрытое из подбора — настройки библиотеки. «Всегда запрещено» сразу под «Не показывать»: оба про то, чего не видеть, а
// свои запретные темы лежат внутри него — поле ввода на странице одно. Знакомые языки — в «Вид и игра», у языка сайта
const ShownTab = ({ t, owner, showToast, tags }) => (
  <>
    <NotShown t={t} Title={HelpTitle} showToast={showToast} />
    {owner && (
      <>
        <BlockedList t={t} showToast={showToast} />
        <FavoriteTags t={t} showToast={showToast} tags={tags} />
        <DismissedPicks t={t} showToast={showToast} />
      </>
    )}
  </>
);

// «Разбор»: что библиотека делает с файлами игр — разбирает картинки для поиска
const ScanTab = ({ t, lang, showToast }) => (
  <>
    <PictureAnalysis t={t} lang={lang} showToast={showToast} />
    <AnalysisHelpers t={t} lang={lang} showToast={showToast} />
  </>
);

// «Мой профиль» — у каждого, и у главного администратора тоже: аватар, имя (оно же логин), смена пароля, выход.
// Пароль: прежний — чтобы с чужого открытого устройства пароль не сменили. После смены другие устройства выходят,
// это — остаётся со входом (сервер ставит новую куку)
const AccountTab = ({ t, onLogout, leaving, showToast, me, onMe }) => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, markDone] = useDone();

  const submit = async (e) => {
    e.preventDefault();
    if (!current || !next) { setError(t.auth_fill); return; }
    if (next.length < MIN_PASS) { setError(t.auth_pass_hint(MIN_PASS)); return; }
    if (next !== next2) { setError(t.auth_mismatch); return; }
    setError('');
    setBusy(true);
    try {
      const data = await post('/api/account/password', { current, next });
      setCurrent(''); setNext(''); setNext2('');
      markDone();
      showToast(data.otherDevicesSignedOut ? t.set_pass_done_others : t.set_pass_done, 'success');
    } catch (err) {
      setError(errorText(t, err, { byStatus: { 401: t.set_pass_wrong, 429: t.login_too_many }, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {me && <ProfileEditor t={t} person={me} self showToast={showToast} onChanged={onMe} />}
      <form className="set-section set-form" onSubmit={submit} noValidate data-section="password">
        <h3 className="set-title">{t.set_pass_title}</h3>
        {/* Скрытое имя — менеджеру паролей, чтобы он обновил нужную запись */}
        <input type="text" name="username" autoComplete="username" hidden readOnly value={me?.name || ''} />
        <label className="auth-field">
          <span className="auth-label">{t.set_pass_current}</span>
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} aria-invalid={!!error} />
        </label>
        <label className="auth-field">
          <span className="auth-label">{t.set_pass_new}</span>
          <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} aria-invalid={!!error} />
          <span className="auth-hint">{t.auth_pass_hint(MIN_PASS)}</span>
        </label>
        <label className="auth-field">
          <span className="auth-label">{t.auth_pass2}</span>
          <input type="password" autoComplete="new-password" value={next2} onChange={(e) => setNext2(e.target.value)} aria-invalid={!!error} />
        </label>
        <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
        <button type="submit" className="save-btn set-submit" disabled={busy} aria-busy={busy || undefined} data-done={done ? '' : undefined}><DoneMark done={done} word>{busy ? t.auth_busy : t.set_pass_save}</DoneMark></button>
        <p className="set-hint">{t.set_pass_note}</p>
      </form>
      <section className="set-section">
        <h3 className="set-title">{t.logout}</h3>
        <p className="set-hint">{t.logout_text}</p>
        <button type="button" className="meta-status-btn" aria-busy={leaving || undefined} onClick={onLogout}>{t.logout}</button>
      </section>
    </>
  );
};

// Восстановить из копии: выбрать архив — спросить — отправить. Что вернулось и каких игр не хватает
// показываем здесь же, а не тостом: список может быть длинным
const RestoreSection = ({ t, onLibraryChanged, onToLibrary }) => {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  // Файл под другим паролем: оставляем выбранный файл и просим пароль тут же, без второго «Точно восстановить?»
  const [kept, setKept] = useState(null);
  const [pass, setPass] = useState('');

  const send = async (file, password) => {
    setBusy(true); setError(''); setResult(null);
    try {
      const form = new FormData();
      // Поле пароля — до файла: сервер видит его, когда файл ещё грузится
      if (password) form.append('password', password);
      form.append('backup', file);
      const res = await fetch('/api/backup/restore', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw httpError(res, data);
      setKept(null); setPass('');
      setResult(data);
      onLibraryChanged?.();
    } catch (err) {
      if (err.reason === 'backup-password') setKept(file);
      setError(errorText(t, err, { fallback: t.restore_err, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!(await confirmDialog({ title: t.restore_q, name: file.name, text: t.restore_text, confirmLabel: t.restore_go }))) return;
    setKept(null); setPass('');
    send(file, '');
  };

  return (
    <section className="set-section">
      <HelpTitle t={t} title={t.restore_title} hint={t.restore_hint} />
      <input ref={fileRef} className="set-file" type="file" accept=".zip,.7z" onChange={pick} />
      <button type="button" className="meta-status-btn" disabled={busy} onClick={() => fileRef.current?.click()}>
        {busy ? t.restore_busy : t.restore_pick}
      </button>
      {kept && (
        <form className="bk-pass" onSubmit={(e) => { e.preventDefault(); if (pass && !busy) send(kept, pass); }}>
          <label className="auth-field">
            <span className="auth-label">{t.bk_pass_label}</span>
            <input type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} aria-describedby="restore-file-pass-why" />
            <span className="set-hint" id="restore-file-pass-why">{t.bk_pass_why}</span>
          </label>
          <button type="submit" className="meta-status-btn" disabled={busy || !pass}>{busy ? t.restore_busy : t.bk_restore}</button>
        </form>
      )}
      <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
      {result && <RestoreResult t={t} result={result} onLibrary={onToLibrary} Summary={Summary} />}
    </section>
  );
};

// «Скачать резервную копию»: сервер сначала собирает весь архив — секунды, а то и минуту. Ссылкой <a download> в это время ничего
// не происходило, а ошибка приходила испорченным файлом. Поэтому сами ждём ответа с надписью «Собираю копию…», файл отдаём, когда
// он готов, а ошибку — тостом
const BackupDownload = ({ t, showToast }) => {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/backup');
      if (!res.ok) throw httpError(res, await res.json().catch(() => ({})));
      await saveResponse(res);
    } catch (err) {
      showToast?.(errorText(t, err, { offline: t.srv_lost }), 'error');
    } finally {
      setBusy(false);
    }
  };
  return <button type="button" className="save-btn set-submit set-backup-download" disabled={busy} onClick={download}>{busy ? t.backup_building : t.backup_download}</button>;
};

// «Отправить копию сейчас» — та же кнопка, что в «Уведомлениях» (TelegramPanel): копию ищут среди копий, а не среди сообщений.
// Строки нет, пока бот не привязан к чату: слать некуда. Время последней копии заодно ложится в строку под «Копиями»
const BackupSend = ({ t, lang, showToast, onBackupAt }) => {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const read = () => fetch('/api/telegram').then((r) => (r.ok ? r.json() : null));
  useEffect(() => {
    let alive = true;
    read().then((d) => { if (alive && d) { setSt(d); onBackupAt?.(d.backupAt || 0); } }, () => {});
    return () => { alive = false; };
  }, [onBackupAt]);
  if (!st?.linked) return null;
  const send = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/telegram/backup', { method: 'POST' });
      if (!res.ok) throw httpError(res, await res.json().catch(() => ({})));
      const d = await read();
      if (d) { setSt(d); onBackupAt?.(d.backupAt || 0); }
      showToast(t.tg_backup_sent, 'success');
    } catch (err) { showToast(errorText(t, err, { offline: t.srv_lost }), 'error'); } finally { setBusy(false); }
  };
  const when = st.backupAt > 0 ? new Date(st.backupAt).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  return (
    <section className="set-section" data-section="backup-send">
      <h3 className="set-title">{t.tg_backup_title}</h3>
      {when && <p className="set-hint">{t.tg_backup_last(when)}</p>}
      <button type="button" className="meta-status-btn" disabled={busy} onClick={send}>{busy ? t.backup_building : t.tg_backup_now}</button>
    </section>
  );
};

const BackupTab = ({ t, lang, onLibraryChanged, info, setInfo, showToast, onBackupAt, onToLibrary, onCopies }) => (
  <>
    <BackupCopies t={t} lang={lang} showToast={showToast} onLibraryChanged={onLibraryChanged} onToLibrary={onToLibrary} onData={onCopies} Summary={Summary}
      how={<HowLink t={t} lang={lang} part="backup" />} />
    <section className="set-section">
      <HelpTitle t={t} title={t.backup_download} hint={t.set_backup_text} />
      <ul className="set-list">
        <li>{t.set_backup_in}</li>
        <li>{t.set_backup_out}</li>
      </ul>
      <BackupDownload t={t} showToast={showToast} />
    </section>
    <RestoreSection t={t} onLibraryChanged={onLibraryChanged} onToLibrary={onToLibrary} />
    <BackupSend t={t} lang={lang} showToast={showToast} onBackupAt={onBackupAt} />
    {/* Пароль копий: им запирается копия, которую библиотека шлёт в Telegram, им же открывается при восстановлении */}
    <SecretField t={t} name="backup" info={info} setInfo={setInfo} showToast={showToast} secretInput
      title={t.set_secret.backup.title} text={t.set_secret.backup.text} check={(v) => v.length >= 8} />
  </>
);

// Корзина: удалённые игры 30 дней. Вернуть — со всеми данными; стереть — сразу и навсегда
// Файлы игры с полки (item.shelf): карточка — в библиотеке. Вернуть — игра снова на месте; стереть — карточка остаётся
// на полке, и список игр об этом узнаёт сразу (onErased): «Вернуть» в её окне больше не предлагается
// short — экран раздела на телефоне: над ним уже крупно «Корзина», заголовок списка говорит о другом
const TrashTab = ({ t, lang, onRestore, onErased, onCount, short = false }) => {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    fetch('/api/games/trash')
      .then(async (res) => { const data = await res.json().catch(() => ({})); if (!res.ok) throw httpError(res, data); return data; })
      .then((d) => { if (alive) setItems(d.items); }, (e) => { if (alive) setError(errorText(t, e)); });
    return () => { alive = false; };
  }, [t, reload]);

  const restore = async (item) => {
    setBusy(item.key);
    if (await onRestore(item.key, item.shelf ? t.shelf_restored : undefined)) setItems((list) => list.filter((i) => i.key !== item.key));
    setBusy('');
  };
  const erase = async (item) => {
    const text = item.vanished ? t.trash_erase_vanished_text : item.shelf ? t.trash_erase_shelf_text : t.trash_erase_text;
    if (!(await confirmDialog({ title: t.trash_erase_q, name: item.title, cover: item.cover ? getCoverUrl(item, 360) : null, text, confirmLabel: t.trash_erase, danger: true }))) return;
    setBusy(item.key);
    try {
      const res = await fetch(`/api/games/trash/${encodeURIComponent(item.key)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw httpError(res, data);
      setItems((list) => list.filter((i) => i.key !== item.key));
      if (item.shelf) onErased?.();
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy('');
    }
  };

  // Сколько игр в корзине — строка состояния под вкладкой; своего запроса у окна на это нет
  useEffect(() => { onCount?.(items ? items.length : null); }, [items, onCount]);

  const total = (items || []).reduce((sum, i) => sum + (i.size || 0), 0);
  return (
    <section className="set-section">
      {/* Пустая корзина: «Пусто» уже сказано строкой состояния под названием раздела — здесь одна тихая строка, без второго заголовка */}
      {items?.length !== 0 && <HelpTitle t={t} title={short ? t.trash_head : t.trash_title} hint={t.trash_hint} />}
      {error && <StateView kind="error" title={error} onRetry={() => { setError(''); setItems(null); setReload((n) => n + 1); }} retryLabel={t.retry} />}
      {!items && !error && <StateView kind="loading" />}
      {items?.length === 0 && <p className="set-hint">{t.trash_empty_hint}</p>}
      {items?.length > 0 && (
        <>
          <p className="set-hint">{t.trash_total(items.length, fmtSize(total, t))}</p>
          {/* Ведомость, как таблица библиотеки в Steam: подписи колонок сверху, размер справа, срок полоской.
              На телефоне колонок две (игра и размер), срок и кнопки уходят под название */}
          <div className="trash-head" aria-hidden="true">
            <span>{t.trash_col_game}</span><span className="trash-col-size">{t.trash_col_size}</span><span className="trash-col-days">{t.trash_col_days}</span>
          </div>
          <ul className="trash-list">
            {items.map((item) => (
              <li key={item.key} className="trash-item">
                {item.cover ? <img className="trash-cover" src={getCoverUrl(item, 360)} alt="" loading="lazy" /> : <span className="trash-cover" aria-hidden="true" />}
                <div className="trash-info">
                  <span className="trash-name" data-tip={item.title} data-tip-clipped="">{item.title}</span>
                  {/* Папку убрали мимо приложения — в корзине только запись: вернётся сама вместе с папкой */}
                  <span className="trash-meta">
                    {item.vanished ? t.trash_meta_vanished(timeAgo(item.deletedAt, lang)) : item.shelf ? t.trash_meta_shelf(timeAgo(item.deletedAt, lang)) : t.trash_meta(timeAgo(item.deletedAt, lang))}
                  </span>
                  {item.vanished && !item.taken && <span className="trash-meta">{t.trash_vanished_hint}</span>}
                  {item.shelf && !item.taken && <span className="trash-meta">{t.trash_shelf_hint}</span>}
                </div>
                <span className="trash-size">{item.vanished ? '' : fmtSize(item.size, t)}</span>
                <span className="trash-days">
                  {t.trash_days(item.daysLeft)}
                  <span className="trash-gauge" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, (item.daysLeft / 30) * 100))}%` }} /></span>
                </span>
                <div className="trash-actions">
                  {(!item.vanished || item.taken) && (
                    <button type="button" className="meta-status-btn" disabled={!!busy || (!item.vanished && item.taken)} data-tip={!item.vanished && item.taken ? t.trash_taken : undefined} onClick={() => restore(item)}>{t.trash_restore}</button>
                  )}
                  <button type="button" className="meta-status-btn subtle" disabled={!!busy} onClick={() => erase(item)}>{t.trash_erase}</button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
};

// Ключ или пароль, который раньше задавался только в .env на сервере (api/src/utils/secrets.js): из .env —
// он главный, тут только видно, что он есть. Иначе — вписать здесь. Сам ключ сервер не отдаёт — только
// хвост. name — scraper, telegram, backup; check — быстрая проверка вида до отправки;
// onSaved — после сохранения (Telegram перечитывает своё состояние)
// parts — значение из нескольких полей (name=значение): поле на каждое, как они называются у службы. Вставили в
// любое поле всю строку — она сама разложится по полям
// bare — внутри строки службы (ServiceRow): название уже в строке, своё не повторяем
const SecretField = ({ t, lang, name, info, setInfo, showToast, title, text, steps, check, secretInput = false, link, onSaved, parts, bare = false }) => {
  const [key, setKey] = useState('');
  const [vals, setVals] = useState({});
  const setPart = (part, v) => {
    const pairs = [...String(v).matchAll(/([A-Za-z_][\w-]*)=([^;\s]+)/g)].filter(([, k]) => parts.some((p) => p.name === k));
    if (pairs.length) setVals((m) => ({ ...m, ...Object.fromEntries(pairs.map(([, k, x]) => [k, x])) }));
    else setVals((m) => ({ ...m, [part]: v.trim() }));
  };
  const composed = parts ? parts.filter((p) => vals[p.name]).map((p) => `${p.name}=${vals[p.name]}`).join('; ') : '';
  const value = parts ? composed : key.trim();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, markDone] = useDone();
  const cur = info?.[name];
  const L = t.set_secret[name];

  const save = async (value) => {
    if (value && check && !check(value)) { setError(L.bad); return; }
    setError('');
    setBusy(true);
    try {
      const next = await post(`/api/settings/${name}`, { key: value });
      setInfo(next);
      setKey('');
      setVals({});
      if (value) markDone();
      // Сайт не ответил — ключ сохранён, но не проверен
      showToast(value ? (next.checked === false ? t.set_secret_unchecked : L.saved) : L.removed, 'success');
      onSaved?.();
    } catch (err) {
      // Сайт не принял (вход устарел, токен чужой) — своё сообщение; вид не тот — «не похоже»
      setError(errorText(t, err, { byStatus: { 400: err?.reason === 'refused' ? L.refused : L.bad }, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (await confirmDialog({ title: L.remove_q, text: L.remove_text, confirmLabel: L.remove, danger: true })) save('');
  };

  return (
    <section className="set-section" data-secret={name}>
      {/* Без заголовка (внутри строки службы) пояснение на виду, но на телефоне — первое предложение, остальное за «?» (LeadHint):
          под полем одна фраза, а не абзац */}
      {!bare && text ? <HelpTitle t={t} title={title} hint={text} /> : (<>
        {!bare && <h3 className="set-title">{title}</h3>}
        {text && <LeadHint t={t} text={text} />}
      </>)}
      {steps && !cur?.set && <ol className="set-list set-steps">{steps.map((step, i) => <li key={i}>{step}</li>)}</ol>}
      {!cur ? <InfoLoad t={t} setInfo={setInfo} />
        : cur.fromEnv ? <p className="set-status ok">{L.env(cur.tail)}</p>
          : (
            <form className="set-form" onSubmit={(e) => { e.preventDefault(); save(value); }} noValidate>
              {/* auto — служба рядом из docker-compose нашлась сама (api/src/utils/nearby.js); nearby — как её включить */}
              <p className={`set-status${cur.set ? ' ok' : ''}`}>{cur.auto ? `${L.auto}` : cur.set ? `${L.has(cur.tail)}` : L.none}</p>
              {!cur.set && L.nearby && <p className="set-hint">{L.nearby} <HowLink t={t} lang={lang} part="nearby" /></p>}
              {parts ? parts.map((p) => (
                <label key={p.name} className="auth-field">
                  <span className="auth-label">{p.label}</span>
                  <input type={secretInput ? 'password' : 'text'} autoComplete={secretInput ? 'new-password' : 'off'} spellCheck={false} autoCapitalize="none"
                    value={vals[p.name] || ''} placeholder={p.optional ? L.optional : ''} onChange={(e) => setPart(p.name, e.target.value)} aria-invalid={!!error} />
                </label>
              )) : (
                <label className="auth-field">
                  <span className="auth-label">{cur.set && !cur.auto ? L.replace : L.key}</span>
                  <input type={secretInput ? 'password' : 'text'} autoComplete={secretInput ? 'new-password' : 'off'} spellCheck={false} autoCapitalize="none" value={key}
                    onChange={(e) => setKey(e.target.value)} aria-invalid={!!error} />
                </label>
              )}
              <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
              <div className="set-row">
                <button type="submit" className="save-btn set-submit" disabled={busy || !value} aria-busy={busy || undefined} data-done={done ? '' : undefined}><DoneMark done={done} word>{busy && name !== 'backup' && name !== 'scraper' ? t.set_secret_checking : t.set_save}</DoneMark></button>
                {cur.set && !cur.auto && <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={remove}>{L.remove}</button>}
              </div>
            </form>
          )}
      {link && <a className="set-ext" href={link.href} target="_blank" rel="noopener noreferrer">{link.label} <IconExternal /></a>}
    </section>
  );
};

// Сторож: отметиться сейчас и показать, чем кончилось (api: services/watchdog.js)
const WatchdogCheck = ({ t, showToast }) => {
  const W = t.set_secret.watchdog;
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await post('/api/settings/watchdog/check', {});
      showToast(r.ok ? W.ok : W.fail(W.why(r)), r.ok ? 'success' : 'error');
    } catch { showToast(W.fail(t.srv_lost), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="set-row">
      <button type="button" className="meta-status-btn" disabled={busy} aria-busy={busy || undefined} onClick={run}>{W.check}</button>
    </div>
  );
};

// MyJDownloader для «Загрузить» в «Найти» (api/src/services/myjd.js): почта, пароль, устройство и папка «Входящие»,
// как её видит сервер JDownloader. Хранится одним JSON; наружу — только «задан». При сохранении сервер входит и ищет
// устройство. Своя форма, а не SecretField с parts: тот склеивает поля в «имя=значение; …», а в пароле может быть что угодно
const MyJdField = ({ t, info, setInfo, showToast, linked = false, bare = false }) => {
  const L = t.set_secret.myjd;
  const cur = info?.myjd;
  // Пока не правили — поля из сохранённого: поменять устройство или папку, не вводя почту и пароль заново
  const [edited, setF] = useState(null);
  const f = edited || { email: cur?.email || '', password: '', device: cur?.device || 'server', folder: cur?.folder || '' };
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (value) => {
    setError('');
    setBusy(true);
    try {
      setInfo(await post('/api/settings/myjd', { key: value }));
      setF(null);
      showToast(value ? L.saved : L.removed, 'success');
    } catch (err) {
      // Причина точнее общего «не пустил»: неверная почта, пароль, нет устройства
      setError(errorText(t, err, { byStatus: { 400: err?.reason === 'refused' ? L.why[err.why] || L.refused : L.bad }, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (await confirmDialog({ title: L.remove_q, text: L.remove_text, confirmLabel: L.remove, danger: true })) save('');
  };
  const field = (name, type = 'text') => (
    <label className="auth-field">
      <span className="auth-label">{L.fields[name]}</span>
      <input type={type} autoComplete={type === 'password' ? 'new-password' : 'off'} spellCheck={false} autoCapitalize="none"
        value={f[name]} onChange={(e) => setF({ ...f, [name]: e.target.value })} aria-invalid={!!error}
        placeholder={name === 'password' && cur?.email && f.email.trim().toLowerCase() === cur.email.toLowerCase() ? L.password_keep : undefined} />
    </label>
  );
  return (
    <section className="set-section" data-secret="myjd">
      {!bare ? <HelpTitle t={t} title="MyJDownloader" hint={L.text} /> : <LeadHint t={t} text={L.text} />}
      {!cur ? <InfoLoad t={t} setInfo={setInfo} />
        : cur.fromEnv ? <p className="set-status ok">{L.env}</p>
          : (
            <form className="set-form" onSubmit={(e) => { e.preventDefault(); save(JSON.stringify(f)); }} noValidate>
              <p className={`set-status${cur.set ? ' ok' : ''}`}>{cur.set ? `${L.has}` : L.none}</p>
              {field('email', 'email')}
              {field('password', 'password')}
              {field('device')}
              {field('folder')}
              <p className="set-hint">{linked ? L.linked_hint : L.folder_hint}</p>
              <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
              <div className="set-row">
                <button type="submit" className="save-btn set-submit" disabled={busy || !f.email.trim() || (!f.password && f.email.trim().toLowerCase() !== (cur?.email || '').toLowerCase())}>{busy ? t.set_secret_checking : t.set_save}</button>
                {cur.set && <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={remove}>{L.remove}</button>}
              </div>
            </form>
          )}
    </section>
  );
};

// Seedbox: сервер, куда качает JDownloader. Пароль — один раз: сервер Mimikin заводит там свой ключ и дальше
// раз в минуту сам забирает готовые архивы во «Входящие» (api/src/services/seedbox.js)
// st — состояние с сервера (/api/settings/seedbox): его же показывает строка службы, поэтому читает его вкладка
const SeedboxField = ({ t, lang, info, setInfo, showToast, st, setSt, bare = false }) => {
  const L = t.set_secret.seedbox;
  // Настроенный — поля заполнены тем, что сохранено: поменять пароль или папку, не вспоминая остальное. Пришло
  // сохранённое позже — вкладка пересоздаёт форму (key), и поля заполняются заново
  const [f, setF] = useState(() => ({ host: st?.host || '', port: String(st?.port || 22), user: st?.user || '', password: '', folder: st?.folder || '' }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const cur = info?.seedbox;
  const save = async (value) => {
    setError('');
    setBusy(true);
    try {
      setInfo(await post('/api/settings/seedbox', { key: value }));
      setF((v) => ({ ...v, password: '' }));
      showToast(value ? L.saved : L.removed, 'success');
    } catch (err) {
      // Подробности отказа сервер пишет только по-русски: сюда, к другим языкам, они не идут (по-русски errorText отдаст их сам)
      setError(errorText(t, err, { byStatus: { 400: err?.reason === 'refused' ? L.refused : L.bad, 502: L.refused }, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };
  const pull = async () => {
    setBusy(true);
    try { setSt(await post('/api/settings/seedbox/pull', {})); } catch (err) { setError(errorText(t, err)); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (await confirmDialog({ title: L.remove_q, text: L.remove_text, confirmLabel: L.remove, danger: true })) save('');
  };
  const field = (name, type = 'text', extra = {}) => (
    <label className="auth-field">
      <span className="auth-label">{L.fields[name]}</span>
      <input type={type} autoComplete={type === 'password' ? 'new-password' : 'off'} spellCheck={false} autoCapitalize="none"
        value={f[name]} onChange={(e) => setF((v) => ({ ...v, [name]: e.target.value }))} aria-invalid={!!error} {...extra} />
    </label>
  );
  return (
    <section className="set-section" data-secret="seedbox">
      {!bare ? <HelpTitle t={t} title={L.title} hint={L.text} /> : <LeadHint t={t} text={L.text} />}
      {!cur ? <InfoLoad t={t} setInfo={setInfo} />
        : cur.fromEnv ? <p className="set-status ok">{L.env}</p>
          : (
            <form className="set-form" onSubmit={(e) => { e.preventDefault(); save(JSON.stringify(f)); }} noValidate>
              <p className={`set-status${cur.set ? ' ok' : ''}`}>{cur.set && st?.set ? `${L.has(`${st.user}@${st.host}`, st.folder || '~')}` : L.none}</p>
              {cur.set && st?.set && (
                <p className={`set-hint${st.error ? ' set-error' : ''}`}>
                  {st.error ? L.last_error(passWhy(t, st)) : st.last ? L.last_ok(timeAgo(st.last, lang), st.pulled) : L.waiting}
                </p>
              )}
              {field('host', 'text', { placeholder: 'seedbox.example.com' })}
              {field('port', 'text', { inputMode: 'numeric' })}
              {field('user')}
              {field('password', 'password', { placeholder: cur.set ? L.password_again : '' })}
              {field('folder', 'text', { placeholder: 'downloads/jdownloader2/Games/Mimikin' })}
              <p className="set-hint">{L.folder_hint}</p>
              <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
              <div className="set-row">
                <button type="submit" className="save-btn set-submit" disabled={busy || !f.host.trim() || !f.user.trim() || !f.password || !f.folder.trim()}>{busy ? t.set_secret_checking : cur.set ? L.resave : L.connect}</button>
                {cur.set && <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={pull}>{L.pull}</button>}
                {cur.set && <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={remove}>{L.remove}</button>}
              </div>
            </form>
          )}
    </section>
  );
};

// Параметр, который раньше был только в .env (api/src/utils/options.js): число с кнопкой «Сохранить». Задан в .env —
// только видно, какой. Отличается от значения по умолчанию — есть и «Вернуть»
const OptionNumber = ({ t, info, setInfo, showToast, name, label, hint }) => {
  const o = info?.options?.[name];
  const [v, setV] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, markDone] = useDone();
  if (!o) return null;
  const save = async (value) => {
    setError('');
    setBusy(true);
    try {
      setInfo(await post('/api/settings/options', { name, value }));
      setV('');
      if (value !== null) markDone();
      showToast(t.set_option_saved, 'success');
    } catch (err) {
      setError(errorText(t, err, { byStatus: { 400: t.set_option_bad(o.min, o.max) }, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="set-form set-option" onSubmit={(e) => { e.preventDefault(); save(Number(v)); }} noValidate data-option={name}>
      <label className="auth-field">
        <span className="auth-label">{label}</span>
        {o.fromEnv
          ? <span className="set-status ok">{t.set_option_env(o.value)}</span>
          : <input type="number" inputMode="numeric" min={o.min} max={o.max} value={v} placeholder={String(o.value)}
            onChange={(e) => setV(e.target.value)} aria-invalid={!!error} />}
      </label>
      {hint && <p className="set-hint">{hint(o.def)}</p>}
      <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
      {!o.fromEnv && (
        <div className="set-row">
          <button type="submit" className="meta-status-btn" disabled={busy || v.trim() === ''} aria-busy={busy || undefined} data-done={done ? '' : undefined}><DoneMark done={done} word>{busy ? t.saving : t.set_save}</DoneMark></button>
          {o.value !== o.def && <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={() => save(null)}>{t.set_option_reset(o.def)}</button>}
        </div>
      )}
    </form>
  );
};

// Сводка служб с сервера (services/quota.js): есть ли ключ, отвечает ли служба, сколько осталось и когда обновится.
// fresh — спросить службы заново (кнопка «Проверить службы»)
const useServices = (info) => {
  const [data, setData] = useState(null);
  const [fresh, setFresh] = useState(0);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let alive = true;
    fetch(`/api/settings/services${fresh ? '?fresh=1' : ''}`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setData(d); }).catch(() => {}).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [fresh, info]);
  return { svc: data?.services || {}, sites: data?.sites || [], busy, refresh: () => { setBusy(true); setFresh((n) => n + 1); } };
};

// Состояние строки службы с ключом: [тон, слово]. Тон — цвет: ok золото, off приглушённый, bad красный
const keyState = (t, cur, s) => {
  const S = t.set_row_state;
  if (!cur?.set) return ['off', S.off];
  // У нейросети не лимит месяца, а счёт (unit usd): «нет денег», а не «лимит исчерпан»
  if (s?.exhausted) return ['bad', s.unit === 'usd' ? S.money : S.exhausted];
  if (s?.ok === false) return ['bad', S.refused];
  return ['ok', cur.fromEnv ? S.env : S.on];
};

// Остаток лимита строкой: DeepL и ScraperAPI называют его сами, у Microsoft и Google — счётчик библиотеки
const quotaLine = (t, lang, name, s) => {
  if (!s?.key) return '';
  if (name === 'libre') return t.svc_unlimited;
  if (!(s.limit > 0)) return '';
  // Служба отказывает, а счётчик полный: «осталось 1 000 000» рядом с «Лимит исчерпан» только путает
  if (s.exhausted && s.left >= s.limit) return t.svc_refuses;
  const num = (n) => Number(n || 0).toLocaleString(lang);
  const date = (at) => new Date(at).toLocaleDateString(lang, { day: 'numeric', month: 'long' });
  // DeepL даты не назвал — не обещаем: у бесплатного ключа запас бывает разовым, а не на месяц
  return [t.svc_left(num(s.left), num(s.limit), t.svc_unit[s.unit]), s.resetAt ? t.svc_reset(date(s.resetAt)) : name === 'deepl' ? '' : t.svc_reset_monthly, s.from === 'local' ? t.svc_local : '']
    .filter(Boolean).join(', ');
};

// Нейросеть (api: services/quota.js, llmState): лимита месяца нет. У DeepSeek — что на счёте (говорит сама служба) и $ за месяц по
// подсчёту библиотеки; у другой службы цены не знаем — сколько знаков ушло ей за месяц
const llmLine = (t, lang, s) => {
  if (!s?.key) return '';
  const L = t.svc_llm;
  const month = Number.isFinite(s.usd) ? L.spent(s.usd) : s.chars > 0 ? L.sent(Number(s.chars).toLocaleString(lang), s.chars) : '';
  return [s.balance ? L.balance(s.balance.total, s.balance.currency) : '', month].filter(Boolean).join(', ');
};

const ServiceRow = ({ id, open, setOpen, name, desc, quota, state, children }) => (
  <div className={`svc-item${open === id ? ' open' : ''}`}>
    <button type="button" className="svc-item-head" aria-expanded={open === id} aria-controls={`svc-${id}`} onClick={() => setOpen(open === id ? null : id)}>
      <span className="svc-item-main">
        <span className="svc-item-top">
          <span className="svc-item-name">{name}</span>
          {/* Знак — самоцвет из сундука-мимика: горит — работает, тусклый — не настроено, красный — ошибка.
              Не квадратик: пустой читался галочкой. Слово рядом есть всегда, знак его только подкрепляет */}
          <span className={`svc-item-state ${state[0]}`}><i className={`svc-gem ${state[0]}`} aria-hidden="true" />{state[1]}</span>
          <span className="svc-item-chev" aria-hidden="true"><IconChevronRight /></span>
        </span>
        <span className="svc-item-desc">{desc}</span>
        {quota && <span className="svc-item-quota">{quota}</span>}
      </span>
    </button>
    <Reveal open={open === id}><div className="svc-item-body" id={`svc-${id}`}>{children}</div></Reveal>
  </div>
);

const SvcToolbar = ({ t, busy, refresh }) => (
  <div className="svc-toolbar">
    <button type="button" className="meta-status-btn subtle svc-refresh" disabled={busy} onClick={refresh}><IconRefresh />{busy ? t.svc_checking : t.svc_refresh}</button>
  </div>
);

// Строка без раскрытия: источник, которому ключ не нужен (VNDB, Steam) — название, что он даёт и слово «без ключа»
const OpenRow = ({ name, desc, state }) => (
  <div className="svc-item">
    <div className="svc-item-head static">
      <span className="svc-item-main">
        <span className="svc-item-top">
          <span className="svc-item-name">{name}</span>
          <span className="svc-item-state ok"><i className="svc-gem ok" aria-hidden="true" />{state}</span>
        </span>
        <span className="svc-item-desc">{desc}</span>
      </span>
    </div>
  </div>
);

// Сайты, на которые ходит Mimikin (api: utils/sitePace.js): названия для строк «Запросов сегодня»
const SITE_NAMES = { itch: 'itch.io' };
// [тон, слово] строки и итог за день: сколько всего запросов и не просил ли какой-то сайт подождать
const sitesState = (t, sites) => (sites.some((s) => s.pausedUntil) ? ['bad', t.set_row_state.paused] : ['ok', t.set_row_state.running]);
const SitesBody = ({ t, lang, sites }) => {
  const used = sites.filter((s) => s.today > 0 || s.crawl > 0 || s.pausedUntil || s.robots || s.lastOk || s.lastError);
  const time = (at) => new Date(at).toLocaleString(lang, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  return (
    <>
      <LeadHint t={t} text={t.svc_sites_hint} />
      {used.length === 0 && <p className="set-hint">{t.svc_sites_none}</p>}
      {used.map((s) => (
        <p className="set-hint" key={s.site}>
          {t.svc_sites_line(SITE_NAMES[s.site] || s.site, s.today, s.back, s.cap, s.week)}
          {s.crawl > 0 ? `. ${t.svc_sites_crawl(s.crawl, s.crawlCap)}` : ''}
          {s.pausedUntil ? `. ${t.svc_sites_paused(time(s.pausedUntil))}` : ''}
          {s.failingSince ? `. ${t.svc_sites_down(time(s.failingSince), t.svc_sites_what(s.lastError?.what))}` : s.lastError ? `. ${t.svc_sites_err(time(s.lastError.at), t.svc_sites_what(s.lastError.what))}` : ''}
          {s.lastOk ? `. ${t.svc_sites_ok(time(s.lastOk))}` : ''}
          {s.robots ? `. ${t.svc_sites_robots(s.robots)}` : ''}
        </p>
      ))}
    </>
  );
};

// «Задачи»: что сервер делает сам и — тут же — как часто он ходит на чужие сайты (раньше «Запросы к сайтам» стояли среди источников,
// хотя это счёт его действий, а не ключ)
const JobsTab = ({ t, lang, info, showToast, onTotals, onOpenAudit, goTab }) => {
  const [open, setOpen] = useState(null);
  const { sites } = useServices(info);
  return (
    <>
      <BackgroundJobs t={t} lang={lang} showToast={showToast} onTotals={onTotals} onOpenAudit={onOpenAudit} goTab={goTab}>
        <section className="set-section svc-group" data-section="sites">
          <div className="svc-items">
            <ServiceRow id="sites" open={open} setOpen={setOpen} name={t.set_sites_name} desc={t.set_rows.sites} state={sitesState(t, sites)}
              quota={sites.some((s) => s.today > 0) ? t.svc_sites_today(sites.reduce((n, s) => n + s.today, 0)) : ''}>
              <SitesBody t={t} lang={lang} sites={sites} />
            </ServiceRow>
          </div>
        </section>
      </BackgroundJobs>
    </>
  );
};

// «Источники»: откуда библиотека берёт данные игр. itch.io читается через ScraperAPI (страницы игр за защитой сайта,
// страница — 10 кредитов), VNDB и Steam отвечают открыто, ключ им не нужен
const SourcesTab = ({ t, lang, info, setInfo, showToast }) => {
  const [open, setOpen] = useState(null);
  const { svc, busy, refresh } = useServices(info);
  const R = t.set_rows;
  const common = { t, lang, info, setInfo, showToast, bare: true, secretInput: true };
  return (
    <>
      {/* Названия группы нет: раздел называется «Источники» над ней (раньше здесь стояло «Данные игр» — не то, что в меню) */}
      <section className="set-section svc-group">
        <div className="svc-items">
        <ServiceRow id="scraper" open={open} setOpen={setOpen} name="ScraperAPI" desc={R.scraper} quota={quotaLine(t, lang, 'scraper', svc.scraper)} state={keyState(t, info?.scraper, svc.scraper)}>
          {svc.scraper?.today && <p className="set-hint">{t.svc_today(svc.scraper.today.used, svc.scraper.today.limit)}</p>}
          <SecretField {...common} secretInput={false} name="scraper" title="ScraperAPI" text={t.set_scraper_text} check={(v) => /^[A-Za-z0-9]{16,64}$/.test(v)}
            link={{ href: 'https://www.scraperapi.com/', label: t.set_scraper_get }} />
          <OptionNumber t={t} info={info} setInfo={setInfo} showToast={showToast} name="scraper_daily_limit" label={t.set_option.scraper_daily_limit} hint={t.set_option.scraper_daily_limit_hint} />
        </ServiceRow>
        <OpenRow name="VNDB" desc={R.vndb} state={t.set_row_state.open} />
        <OpenRow name="Steam" desc={R.steam} state={t.set_row_state.open} />
        </div>
      </section>
      <SvcToolbar t={t} busy={busy} refresh={refresh} />
    </>
  );
};

// «Перевод»: как он устроен, ключи служб по порядку очереди и словарь терминов
const TL_SERVICES = [
  ['deepl', 'DeepL', (v) => /^[0-9a-f-]{36}(:fx)?$/i.test(v)],
  ['microsoft', 'Microsoft Translator', (v) => /^[A-Za-z0-9]{32,100}([\s,|]+[a-z0-9]{2,30})?$/.test(v)],
  ['google', 'Google Cloud', (v) => /^AIza[0-9A-Za-z_-]{30,45}$/.test(v)],
  ['libre', 'LibreTranslate', (v) => /^https?:\/\/\S+(\s+\S+)?$/.test(v)],
  // Голый ключ DeepSeek или «адрес модель [ключ]» (api/src/services/llm.js). Название — из set_secret.llm.title: служб много
  ['llm', null, (v) => /^sk-[A-Za-z0-9_-]{16,200}$/.test(v) || /^https?:\/\/\S+\s+\S+(\s+\S+)?$/.test(v)],
];
// Нейросеть сама, без кнопки (api/src/utils/options.js): пересказ «Ранее в игре» каждому, кто вернулся после перерыва, и «О чём
// игра», когда окно игры открыли, перевод описания в «Найти». Платит владелец — и за каждого человека, поэтому по умолчанию выключено
// и видно только с ключом
const LLM_AUTO = ['recap_llm', 'about_llm', 'people_llm', 'ask_people'];
// «Спросить игру» для людей (api/src/services/ask.js): потолок дня на всех и сколько уже потрачено сегодня
const AskToday = ({ t }) => {
  const L = t.set_llm_auto;
  const [d, setD] = useState(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/ask/today').then((r) => (r.ok ? r.json() : null)).then((x) => { if (alive) setD(x); }, () => {});
    return () => { alive = false; };
  }, []);
  return d ? <p className="set-hint">{L.ask_today(d.people?.usd || 0, d.people?.asked || 0)}</p> : null;
};
const LlmAuto = ({ t, info, setInfo, showToast }) => {
  const L = t.set_llm_auto;
  const [busy, setBusy] = useState('');
  if (!info?.llm?.set) return null;
  const toggle = async (name, on) => {
    setBusy(name);
    try { setInfo(await post('/api/settings/options', { name, value: on })); } catch (err) { showToast(errorText(t, err), 'error'); } finally { setBusy(''); }
  };
  return (
    <section className="set-section" data-option="llm-auto">
      <p className="set-hint">{L.intro}</p>
      {LLM_AUTO.map((name) => {
        const o = info?.options?.[name];
        if (!o) return null;
        return o.fromEnv
          ? <p key={name} className="set-status ok">{L[name]}: {t.set_option_env(o.value ? t.set_row_state.files_on : t.set_row_state.files_off)}</p>
          : <Toggle key={name} checked={!!o.value} onChange={(on) => toggle(name, on)} busy={busy === name} label={L[name]} hint={L[`${name}_hint`]} t={t} />;
      })}
      {info?.options?.people_llm?.value && !info.options.people_llm.fromEnv && (
        <OptionNumber t={t} info={info} setInfo={setInfo} showToast={showToast} name="people_daily_cents" label={L.people_cap} hint={L.people_cap_hint} />
      )}
      {info?.options?.ask_people?.value && (
        <>
          <OptionNumber t={t} info={info} setInfo={setInfo} showToast={showToast} name="ask_daily_cents" label={L.ask_cap} hint={L.ask_cap_hint} />
          <AskToday t={t} />
        </>
      )}
    </section>
  );
};

// «Проверить модель» (api/src/services/modelCheck.js): десяток маленьких задач теми же путями, что и в деле, и итог по возможностям —
// подходит, слабо, не подходит и почему. Идёт фоном до трёх минут: пока идёт, ход спрашиваем раз в полторы секунды. asked — модель,
// чей итог показан: '' — сохранённая; вписанная в «Модель» другая модель той же службы проверяется, а сохранённая не меняется
const useLlmCheck = (info) => {
  const [st, setSt] = useState(null);
  const [asked, setAsked] = useState('');
  const set = !!info?.llm?.set;
  const running = st?.state === 'running';
  useEffect(() => {
    if (!set) return undefined;
    let alive = true;
    const load = () => fetch(`/api/settings/llm/test${asked ? `?model=${encodeURIComponent(asked)}` : ''}`)
      .then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setSt(d); }, () => {});
    load();
    const timer = running ? setInterval(load, 1500) : null;
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [set, running, asked, info]);
  return { st: set ? st : null, setSt, asked, setAsked };
};
// Строка «Нейросеть» без раскрытия: итог проверки сохранённой модели, пока адрес и модель те же (сервер отдаёт итог только им)
const llmCheckLine = (t, check) => {
  const r = !check.asked && check.st?.state !== 'running' ? check.st?.result : null;
  const ran = r ? r.groups.filter((g) => g.verdict !== 'skip') : [];
  return ran.length ? t.set_llm_check.row(ran.filter((g) => g.verdict === 'ok').length, ran.length) : '';
};
const checkReason = (L, x) => (typeof L.why[x.code] === 'function' ? L.why[x.code](x) : '');
// Ход: по камню на задачу — готовые горят, текущая дышит
const LlmCheckProgress = ({ t, st }) => {
  const L = t.set_llm_check;
  const total = st.total || 0;
  return (
    <div className="llmc-run" role="status" aria-live="polite">
      <span className="llmc-gems" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => <i key={i} className={i < st.done ? 'done' : i === st.done ? 'now' : ''} />)}
      </span>
      <span className="set-hint">{L.progress(st.model || '', st.done || 0, total, L.groups[st.task] || '')}</span>
    </div>
  );
};
const LlmCheckResult = ({ t, lang, r }) => {
  const L = t.set_llm_check;
  const at = new Date(r.at).toLocaleString(lang, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  return (
    <div className="llmc-result">
      <p className="set-status">{L.model_line(r.model.asked, r.model.reported, at)}</p>
      {r.partial && <p className="set-hint set-error">{L.partial}</p>}
      <div className="llmc-table" role="table" aria-label={L.title}>
        <div className="llmc-row llmc-head" role="row">{L.cols.map((c) => <span key={c} role="columnheader">{c}</span>)}</div>
        {r.groups.map((g) => (
          <div key={g.id} className={`llmc-row ${g.verdict}`} role="row" data-group={g.id}>
            <span className="llmc-name" role="cell">{L.groups[g.id] || g.id}</span>
            <span role="cell"><span className={`llmc-chip ${g.verdict}`}>{L.verdict[g.verdict]}</span></span>
            <span className="llmc-why" role="cell">{g.reasons.map((x) => checkReason(L, x)).filter(Boolean).join('; ')}</span>
            <span className="llmc-sec" role="cell">{g.verdict === 'skip' ? '' : L.sec(g.sec)}</span>
          </div>
        ))}
      </div>
      <p className="set-hint">{L.totals(r.totals)} {Number.isFinite(r.totals.usd) ? L.cost(r.totals.usd, r.totals.usdFrom) : L.no_cost}</p>
    </div>
  );
};
const LlmCheck = ({ t, lang, check }) => {
  const L = t.set_llm_check;
  const { st, setSt, setAsked } = check;
  // Одна строка на виду, про модели — за «?»: абзац в пять предложений читают раз
  const help = useHelp();
  const [model, setModel] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!st?.saved) return null;
  const running = st.state === 'running';
  const go = async (e) => {
    e.preventDefault();
    const m = model.trim();
    setError('');
    setBusy(true);
    try {
      setSt(await post('/api/settings/llm/test', { model: m, lang }));
      setAsked(m === st.saved.model ? '' : m);
    } catch (err) {
      setError(errorText(t, err, { byStatus: { 400: L.bad_model, 409: err?.reason === 'running' ? L.already : L.no_engine }, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="set-section llmc" data-section="llm-check">
      <h4 className="llmc-title">{L.title}</h4>
      <p className="set-hint">{L.hint}<HelpMark help={help} t={t} /></p>
      <Reveal open={help.open}><p className="set-hint" id={help.id}>{L.hint_more}</p></Reveal>
      <form className="set-form" onSubmit={go} noValidate>
        <label className="auth-field">
          <span className="auth-label">{L.model}</span>
          <input type="text" autoComplete="off" spellCheck={false} autoCapitalize="none" value={model} placeholder={st.saved.model}
            onChange={(e) => setModel(e.target.value)} disabled={running} aria-invalid={!!error} />
        </label>
        <p className="set-hint">{L.model_hint}</p>
        <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
        <div className="set-row">
          <button type="submit" className="save-btn set-submit" disabled={busy || running}>{running ? L.checking : L.run}</button>
        </div>
      </form>
      {running ? <LlmCheckProgress t={t} st={st} /> : st.result && <LlmCheckResult t={t} lang={lang} r={st.result} />}
    </section>
  );
};

// «Нейросеть» — вкладка со всем про языковую модель: ключ, проверка модели, что она делает сама и расходы. Ключ вписывают один раз, здесь.
// short — экран раздела на телефоне: «Нейросеть» уже написана крупно над ним, и «Нейросеть (DeepSeek и другие)» сразу под ней повторялась
const LlmTab = ({ t, lang, info, setInfo, showToast, short = false }) => {
  const { svc } = useServices(info);
  const check = useLlmCheck(info);
  const line = [llmLine(t, lang, svc.llm), llmCheckLine(t, check)].filter(Boolean).join('; ');
  const L = t.set_secret.llm;
  return (
    <>
      <SecretField t={t} name="llm" info={info} setInfo={setInfo} showToast={showToast} secretInput title={short ? L.head : L.title} text={L.text} steps={L.steps} check={TL_SERVICES.find(([n]) => n === 'llm')[2]} />
      {info?.llm?.set && line && <section className="set-section"><p className="set-status" data-line="llm">{line}</p></section>}
      <LlmCheck t={t} lang={lang} check={check} />
      <LlmAuto t={t} info={info} setInfo={setInfo} showToast={showToast} />
      <LlmSpend t={t} lang={lang} />
    </>
  );
};

const TranslateTab = ({ t, lang, info, setInfo, showToast, goTab }) => {
  const [open, setOpen] = useState(null);
  const { svc, busy, refresh } = useServices(info);
  const check = useLlmCheck(info);
  return (
    <>
      <section className="set-section" data-section="tl-intro">
        <h3 className="set-title">{t.set_tl_services}</h3>
        <LeadHint t={t} text={t.set_tl_intro} />
      </section>
      <div className="svc-items">
        {TL_SERVICES.map(([name, title, valid]) => (
          <ServiceRow key={name} id={name} open={open} setOpen={setOpen} name={title || t.set_secret[name].title} desc={t.set_rows[name]}
            quota={name === 'llm' ? [llmLine(t, lang, svc.llm), llmCheckLine(t, check)].filter(Boolean).join('; ') : quotaLine(t, lang, name, svc[name])}
            state={keyState(t, info?.[name], svc[name])}>
            {name === 'llm' ? (
              <section className="set-section" data-secret="llm-go">
                <p className="set-hint">{t.set_tl_llm.text}</p>
                <div className="set-row"><button type="button" className="meta-status-btn" onClick={() => goTab('llm')}>{t.set_tl_llm.go}</button></div>
              </section>
            ) : (
              <SecretField t={t} lang={lang} name={name} info={info} setInfo={setInfo} showToast={showToast} bare secretInput={name !== 'libre'}
                title={t.set_secret[name].title} text={t.set_secret[name].text} steps={t.set_secret[name].steps} check={valid} />
            )}
          </ServiceRow>
        ))}
      </div>
      <SvcToolbar t={t} busy={busy} refresh={refresh} />
      <TermsSection t={t} showToast={showToast} />
    </>
  );
};

// Две установки на одном JDownloader (api/src/services/relay.js): на одной — адрес другой и «Связать», на другой —
// «Разрешить». Ролей нет: каждая сама находит свои архивы. st — состояние с сервера (/api/settings/relay)
const RelayField = ({ t, lang, showToast, st, setSt }) => {
  const L = t.set_relay;
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Пока открыто — спрашиваем сервер каждые 3 с: там нажали «Разрешить» или сюда пришла просьба связать
  useEffect(() => {
    const id = setInterval(() => fetch('/api/settings/relay').then((r) => (r.ok ? r.json() : null)).then((d) => d && setSt(d)).catch(() => {}), 3000);
    return () => clearInterval(id);
  }, [setSt]);
  const act = async (what, body = {}, done = '') => {
    setError('');
    setBusy(true);
    try {
      setSt(await post(`/api/settings/relay/${what}`, body));
      if (done) showToast(done, 'success');
    } catch (err) {
      setError(errorText(t, err, { byStatus: { 502: L.no_answer, 409: L.conflict }, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };
  const unlink = async () => {
    if (await confirmDialog({ title: L.unlink_q, text: L.unlink_text, confirmLabel: L.unlink, danger: true })) act('unlink', {}, L.unlinked);
  };
  if (!st) return <p className="set-hint">…</p>;
  const o = st.outgoing;
  return (
    <section className="set-section" data-secret="relay">
      <LeadHint t={t} text={L.text} />
      {st.linked ? (
        <>
          <p className="set-status ok">{L.linked_to(st.linked.url)}</p>
          {st.linked.folder && <p className="set-hint">{L.folder(st.linked.folder, st.linked.self)}</p>}
          {st.peer && <p className="set-hint">{L.peer_down}</p>}
          {st.error ? <p className="set-hint set-error">{L.last_error(passWhy(t, st))}</p> : st.last ? <p className="set-hint">{L.last_ok(timeAgo(st.last, lang), st.pulled)}</p> : null}
          <div className="set-row">
            <button type="button" className="meta-status-btn" disabled={busy} onClick={() => act('pull')}>{L.pull}</button>
            <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={unlink}>{L.unlink}</button>
          </div>
        </>
      ) : (
        <>
          {st.asks.map((a) => (
            <div key={a.request} className="set-section" role="alert">
              <p className="set-status">{L.ask(a.url, a.ip && !a.url.includes(a.ip) ? a.ip : '', a.code)}</p>
              <div className="set-row">
                <button type="button" className="save-btn set-submit" disabled={busy} onClick={() => act('approve', { request: a.request }, L.linked)}>{L.approve}</button>
                <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={() => act('deny', { request: a.request })}>{L.deny}</button>
              </div>
            </div>
          ))}
          {o?.status === 'waiting' ? (
            <>
              <p className="set-status">{L.waiting(o.url, o.code)}</p>
              {o.error && <p className="set-hint set-error">{reasonText(t, o.problem) || serverWords(t, o.error)}</p>}
              <div className="set-row">
                <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={() => act('cancel')}>{L.cancel}</button>
              </div>
            </>
          ) : (
            <form className="set-form" onSubmit={(e) => { e.preventDefault(); act('pair', { url, self: window.location.origin }); }} noValidate>
              {o && <p className="set-hint set-error">{o.status === 'denied' ? L.denied(o.url) : L.expired}</p>}
              <label className="auth-field">
                <span className="auth-label">{L.address}</span>
                <input type="text" inputMode="url" autoComplete="off" spellCheck={false} autoCapitalize="none" placeholder="http://192.168.1.10"
                  value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={!!error} />
              </label>
              <p className="set-hint">{L.address_hint}</p>
              <div className="set-row">
                <button type="submit" className="save-btn set-submit" disabled={busy || !url.trim()}>{busy ? t.set_secret_checking : L.pair}</button>
              </div>
            </form>
          )}
        </>
      )}
      <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
    </section>
  );
};

// Закладка «В Mimikin»: на странице файла открывает библиотеку с #jd=<адрес страницы> (App.jsx, JdLinkPanel). Адрес
// библиотеки — тот, с которого открыты настройки. Ссылку javascript: кладём в href мимо React: он такие адреса в разметке
// не пропускает, а закладке нужен именно он. Здесь, в настройках, нажимать её нечем — гасим клик, её надо перетащить
const JdBookmark = ({ t, info }) => {
  const M = t.jd_mark;
  const code = `javascript:(function(){window.open('${window.location.origin}/#jd='+encodeURIComponent(location.href),'_blank')})()`;
  return (
    <section className="set-section" data-section="jd-bookmark">
      {/* Закладку перетаскивают на панель браузера — на сенсорном экране этого нет: там прячем её и подпись к ней
          (.jd-pointer), а заголовок меняем на «Ссылка с телефона» (.jd-touch) */}
      <h3 className="set-title jd-pointer">{M.title}</h3>
      <h3 className="set-title jd-touch">{M.title_phone}</h3>
      <p className="set-hint jd-pointer">{M.hint}</p>
      <div className="set-row jd-pointer">
        <a ref={(el) => el?.setAttribute('href', code)} className="meta-status-btn catalog-primary jd-bookmark" onClick={(e) => e.preventDefault()}>{M.link}</a>
        <span className="set-hint">{M.drag}</span>
      </div>
      <p className="set-hint">{M.phone}</p>
      {/* Строка без раскрытия: бот живёт в «Уведомлениях», здесь только видно, подключён ли он */}
      <div className="jd-touch"><div className="svc-items">
        <div className="svc-item">
          <div className="svc-item-head static">
            <span className="svc-item-main">
              <span className="svc-item-top">
                <span className="svc-item-name">{M.bot}</span>
                <span className={`svc-item-state ${info?.telegram?.set ? 'ok' : 'off'}`}><i className={`svc-gem ${info?.telegram?.set ? 'ok' : 'off'}`} aria-hidden="true" />{info?.telegram?.set ? M.bot_on : M.bot_off}</span>
              </span>
            </span>
          </div>
        </div>
      </div></div>
    </section>
  );
};

// «Загрузки»: «Загрузить» в «Найти» (MyJDownloader) и забор скачанного с seedbox
const DownloadsTab = ({ t, lang, info, setInfo, showToast }) => {
  const [open, setOpen] = useState(null);
  const [box, setBox] = useState(null);
  const [rel, setRel] = useState(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/settings/seedbox').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setBox(d); }).catch(() => {});
    fetch('/api/settings/relay').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setRel(d); }).catch(() => {});
    return () => { alive = false; };
  }, [info]);
  const S = t.set_row_state;
  const boxState = !info?.seedbox?.set ? ['off', S.off] : box?.error ? ['bad', S.error] : ['ok', S.on];
  const relState = rel?.linked ? (rel.error ? ['bad', S.error] : ['ok', t.set_relay.state_linked]) : rel?.asks?.length ? ['bad', t.set_relay.state_ask]
    : rel?.outgoing?.status === 'waiting' ? ['off', t.set_relay.state_waiting] : ['off', S.off];
  return (
    <>
    <section className="set-section svc-group">
    <h3 className="set-title">{t.set_groups.jd}</h3>
    <div className="svc-items">
      <ServiceRow id="myjd" open={open} setOpen={setOpen} name="MyJDownloader" desc={t.set_rows.myjd} state={keyState(t, info?.myjd)}>
        <MyJdField t={t} info={info} setInfo={setInfo} showToast={showToast} linked={!!rel?.linked} bare />
      </ServiceRow>
      <ServiceRow id="seedbox" open={open} setOpen={setOpen} name={t.set_secret.seedbox.title} desc={t.set_rows.seedbox}
        quota={box?.set && box.last ? t.set_row_checked(timeAgo(box.last, lang)) : ''} state={boxState}>
        <SeedboxField key={box?.set ? `${box.host}|${box.user}|${box.folder}` : 'new'} t={t} lang={lang} info={info} setInfo={setInfo} showToast={showToast} st={box} setSt={setBox} bare />
      </ServiceRow>
      <ServiceRow id="relay" open={open} setOpen={setOpen} name={t.set_relay.title} desc={t.set_rows.relay}
        quota={rel?.linked && rel.last ? t.set_row_checked(timeAgo(rel.last, lang)) : ''} state={relState}>
        <RelayField t={t} lang={lang} showToast={showToast} st={rel} setSt={setRel} />
      </ServiceRow>
    </div>
    </section>
    {/* Закладке нужен тот же вход, что и JdLinkPanel, куда она ведёт */}
    {info?.myjd?.set && <JdBookmark t={t} info={info} />}
    </>
  );
};

const TL_LANGS = ['ru', 'en', 'de'];

// Словарь терминов: как перевести команды меню и характеристики. Из переведённых игр библиотеки (за
// какой вариант сколько игр) или встроенный — сервер: services/termlib.js. Слово можно поправить для всех игр;
// у игры может быть своё слово — оно главнее (окно перевода игры, «Слова игры»)
const TermsSection = ({ t, showToast }) => {
  const [data, setData] = useState(null);
  const [lang, setLang] = useState(null);
  // Какое слово правим и что в поле
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch('/api/games/translation/terms').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive) setData(d); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!data) return null;
  const current = lang || TL_LANGS.find((l) => data.games[l] > 0) || t.lang_id;
  const fromLibrary = data.terms.filter((r) => r[current].votes).length;
  // Пустой текст — вернуть слово к тому, что было без правки
  const send = async (ja, text) => {
    setBusy(true);
    try {
      const res = await fetch('/api/games/translation/terms', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: current, src: ja, text }) });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) throw httpError(res, answer);
      setData(answer);
      setEditing(null);
    } catch (err) {
      showToast?.(errorText(t, err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const row = (r, key) => {
    const c = r[current];
    const mine = editing === key;
    return (
      <li key={key}>
        <span className="set-terms-ja" lang="ja">{r.ja}</span>
        {mine ? (
          <span className="set-terms-edit">
            <input className="set-terms-input" value={draft} maxLength={200} aria-label={r.ja} autoFocus onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && draft.trim() && draft.trim() !== c.text && !busy) send(r.ja, draft.trim()); }} />
            <button type="button" className="save-btn" disabled={busy || !draft.trim() || draft.trim() === c.text} onClick={() => send(r.ja, draft.trim())}>{busy ? t.saving : t.set_terms_save}</button>
            <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={() => setEditing(null)}>{t.set_terms_cancel}</button>
          </span>
        ) : (
          <>
            <span className="set-terms-tr">{c.text}</span>
            <span className="set-terms-from">
              {c.own ? t.set_terms_own : c.votes ? t.set_terms_votes(c.votes, c.total) : t.set_terms_builtin}
              {c.check && `, ${t.set_terms_unchecked}`}
            </span>
            <span className="set-terms-act">
              <button type="button" className="tl-wb-link" disabled={busy} onClick={() => { setEditing(key); setDraft(c.text); }}>{t.set_terms_edit}</button>
              {c.own && <button type="button" className="tl-wb-link" disabled={busy} onClick={() => send(r.ja, '')}>{t.set_terms_revert}</button>}
            </span>
          </>
        )}
      </li>
    );
  };
  return (
    <section className="set-section">
      <details className="set-terms">
        <Summary>{t.set_terms_title}</Summary>
        <LeadHint t={t} text={t.set_terms_hint} />
        <p className="set-hint">{t.set_terms_edit_hint}</p>
        <div className="tl-langs" role="radiogroup" aria-label={t.set_terms_title}>
          {TL_LANGS.map((l) => (
            <button key={l} type="button" role="radio" aria-checked={current === l} className={`chip${current === l ? ' active' : ''}`} onClick={() => { setLang(l); setEditing(null); }}>
              {t.tl_names[l]}
            </button>
          ))}
        </div>
        <p className="set-hint">{t.set_terms_count(data.games[current], fromLibrary)}</p>
        <ul className="set-terms-list">
          {data.terms.map((r) => row(r, `m\n${r.ja}`))}
        </ul>
        {(data.packs || []).filter((p) => p.terms.length).map((p) => (
          <details key={p.id} className="set-terms-pack">
            <Summary>{p.title?.[t.lang_id] || p.title?.en || p.id}<span className="set-terms-from">{p.unchecked?.includes(current) ? t.set_terms_unchecked : ''}</span></Summary>
            <ul className="set-terms-list">
              {p.terms.map((r) => row(r, `${p.id}\n${r.ja}`))}
            </ul>
          </details>
        ))}
      </details>
    </section>
  );
};

// Новая версия (api/src/services/updates.js). «Обновить» — через помощника рядом (Watchtower и совместимые): сервер
// уходит на перезапуск, страница ждёт, пока он вернётся с другой версией, и перезагружается. Помощника нет — команда
const UPDATE_WAIT_MS = 10 * 60 * 1000;
const UpdateBlock = ({ t, lang, up, setUp, showToast }) => {
  const U = t.set_update;
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState('');
  const [copied, setCopied] = useState(false);
  // Ожидание новой версии — до закрытия окна: закрыли — не опрашиваем и не перезагружаем страницу
  const waitTimer = useRef(null);
  useEffect(() => () => clearTimeout(waitTimer.current), []);
  const check = async () => {
    setBusy(true);
    try {
      const r = await fetch('/api/settings/update?fresh=1');
      if (r.ok) setUp(await r.json());
    } catch { /* нет сети — оставим прежнее */ } finally { setBusy(false); }
  };
  const update = async () => {
    setPhase('updating');
    try {
      const r = await post('/api/settings/update', {});
      // Копия перед обновлением не вышла: обновление идёт всё равно, но об этом надо сказать
      if (r?.copyWarning) showToast?.(t.upd_copy_warn, 'error');
    } catch (err) {
      setPhase('');
      setUp((u) => ({ ...u, actionError: errorText(t, err) }));
      return;
    }
    const until = Date.now() + UPDATE_WAIT_MS;
    const wait = async () => {
      const v = await fetch('/api/settings').then((r) => (r.ok ? r.json() : null), () => null);
      if (v?.version && v.version !== up.current) return window.location.reload();
      if (Date.now() > until) return setPhase('slow');
      waitTimer.current = setTimeout(wait, 5000);
    };
    waitTimer.current = setTimeout(wait, 5000);
  };
  if (!up) return <p className="set-hint">{U.checking}</p>;
  if (up.off) return <p className="set-hint">{U.off}</p>;
  const command = up.how === 'image' ? `docker pull ${up.image}:latest` : 'git pull && docker compose up -d --build';
  const copy = () => navigator.clipboard?.writeText(command).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => {});
  const when = up.checkedAt ? new Date(up.checkedAt).toLocaleString(lang, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '';
  if (!up.newer) {
    // Закрытый репозиторий и «ещё нет выпусков» — не сбой: своя спокойная строка без «не удалось» (reason без error)
    const said = reasonText(t, up);
    const note = up.error ? U.failed(said || up.error) : said;
    return (
      <div className="set-row set-update-line">
        <p className={`set-status${note ? '' : ' ok'}`}>{note || U.latest}{when && <span className="set-hint">, {U.checked(when)}</span>}</p>
        <button type="button" className="meta-status-btn subtle" disabled={busy} onClick={check}>{busy ? t.svc_checking : U.check}</button>
      </div>
    );
  }
  return (
    <div className="set-update" role="status">
      <p className="set-update-title">{U.available(up.latest)}</p>
      {up.notes?.length > 0 && <ul className="set-update-notes">{up.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {up.url && <a className="set-ext" href={up.url} target="_blank" rel="noopener noreferrer">{U.all_changes} <IconExternal /></a>}
      {up.how === 'button' ? (
        <>
          <p className="set-hint">{phase === 'updating' ? U.updating : phase === 'slow' ? U.slow : U.button_hint}</p>
          <div className="set-row">
            <button type="button" className="save-btn set-submit" disabled={!!phase} onClick={update}>{phase ? U.updating_short : U.update}</button>
          </div>
          {up.actionError && <p className="auth-error" role="alert">{up.actionError}</p>}
        </>
      ) : (
        <>
          <p className="set-hint">{up.how === 'image' ? U.image_hint : U.source_hint}</p>
          <div className="set-command">
            <code>{command}</code>
            <button type="button" className="meta-status-btn" onClick={copy}>{copied ? U.copied : U.copy}</button>
          </div>
        </>
      )}
    </div>
  );
};

// Помощник обновлений (Watchtower и совместимые): адрес его /v1/update и ключ — в базе зашифрованными (api: updater).
// Свой маленький вид, а не SecretField с parts: тот склеивает поля в «имя=значение; …»
const UpdaterField = ({ t, lang, info, setInfo, showToast, onSaved }) => {
  const U = t.set_updater;
  const cur = info?.updater;
  const [f, setF] = useState({ url: '', token: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (value) => {
    setError('');
    setBusy(true);
    try {
      setInfo(await post('/api/settings/updater', { key: value }));
      setF({ url: '', token: '' });
      showToast(value ? U.saved : U.removed, 'success');
      onSaved?.();
    } catch (err) {
      setError(errorText(t, err, { byStatus: { 400: U.bad }, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };
  if (!cur) return null;
  if (cur.fromEnv) return <p className="set-status ok">{U.env}</p>;
  return (
    <form className="set-form" onSubmit={(e) => { e.preventDefault(); save(JSON.stringify(f)); }} noValidate data-secret="updater">
      {/* Как запустить помощника (docker, сеть, ключ) — в README, раздел «Обновление»: в окне одна фраза и ссылка */}
      <p className="set-hint">{U.text} <HowLink t={t} lang={lang} part="update" /></p>
      <p className={`set-status${cur.set ? ' ok' : ''}`}>{cur.set ? `${U.has}` : U.none}</p>
      <label className="auth-field">
        <span className="auth-label">{U.url}</span>
        <input type="url" autoComplete="off" spellCheck={false} autoCapitalize="none" placeholder="http://mimikin-update:8080/v1/update"
          value={f.url} onChange={(e) => setF((v) => ({ ...v, url: e.target.value }))} aria-invalid={!!error} />
      </label>
      <label className="auth-field">
        <span className="auth-label">{U.token}</span>
        <input type="password" autoComplete="new-password" spellCheck={false} value={f.token} onChange={(e) => setF((v) => ({ ...v, token: e.target.value }))} aria-invalid={!!error} />
      </label>
      <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
      <div className="set-row">
        <button type="submit" className="save-btn set-submit" disabled={busy || !f.url.trim()}>{busy ? t.saving : t.set_save}</button>
        {cur.set && <button type="button" className="meta-status-btn subtle" disabled={busy}
          onClick={async () => { if (await confirmDialog({ title: U.remove_q, text: U.remove_text, confirmLabel: U.remove, danger: true })) save(''); }}>{U.remove}</button>}
      </div>
    </form>
  );
};

// «Играть вместе» — свой раздел в «Связи» (раньше строка в «О программе»; api: routes/together.js, services/stun.js): открыт ли свой STUN и на каком порту, 60 кадров дома и сервер-
// посредник (TURN) для игры через интернет. Адрес посредника виден, секрет — только «задан»: пустое поле его не меняет
const TogetherTab = ({ t, lang, info, setInfo, showToast }) => {
  const T = t.set_together;
  const stun = info?.together;
  const turn = info?.turn;
  const [f, setF] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!info) return <StateView kind="loading" />;
  // Ничего не сохранено — Cloudflare: ему не нужны открытые порты, а за туннелем это единственный путь
  const form = f || { kind: turn?.kind || 'cloudflare', url: turn?.url || '', secret: '', keyId: turn?.keyId || '', token: '' };
  const cf = form.kind === 'cloudflare';
  const save = async (value) => {
    setError('');
    setBusy(true);
    try {
      setInfo(await post('/api/settings/turn', { key: value }));
      setF(null);
      showToast(value ? T.saved : T.removed, 'success');
    } catch (err) {
      setError(err?.reason === 'refused' ? T.refused : err?.reason === 'bad' ? (cf ? T.bad_cf : T.bad) : errorText(t, err, { byStatus: { 400: cf ? T.bad_cf : T.bad }, offline: t.srv_lost }));
    } finally {
      setBusy(false);
    }
  };
  const on = stun?.status === 'on';
  const line = on ? T.stun_on(stun.port) : stun?.status === 'taken' || stun?.status === 'error' ? T.stun_taken(stun.listen || stun.port) : T.stun_off;
  return (
    <section className="set-section" data-section="together">
      <p className="set-hint">{T.desc}</p>
      <p className={`set-status${on ? ' ok' : ''}`} data-stun={stun?.status || 'off'}>{line}</p>
      {/* Порт STUN и как его открыть в Docker — в README: в окне только зачем он нужен. «60 кадров» — в «О программе → Для проверки» */}
      <p className="set-hint">{T.stun_hint}</p>
      <HowLink t={t} lang={lang} part="together" />
      <h3 className="set-title">{T.turn_title}</h3>
      <p className="set-hint">{T.turn_text}</p>
      {turn?.fromEnv ? <p className="set-status ok">{T.env(turn.kind === 'cloudflare' ? 'TURN_KEY_ID, TURN_SECRET' : 'TURN_URL, TURN_SECRET')}</p> : (
        <form className="set-form" noValidate data-secret="turn" data-kind={form.kind}
          onSubmit={(e) => { e.preventDefault(); save(JSON.stringify(cf ? { kind: 'cloudflare', keyId: form.keyId.trim(), token: form.token.trim() } : { kind: 'coturn', url: form.url, secret: form.secret })); }}>
          {/* Выбор только переключает форму и ничего не сохраняет */}
          <div className="set-choice" role="radiogroup" aria-label={T.kind_label}>
            {[['cloudflare', T.kind_cf], ['coturn', T.kind_own]].map(([kind, label]) => (
              <button key={kind} type="button" role="radio" aria-checked={form.kind === kind} data-kind={kind}
                className={`set-choice-btn${form.kind === kind ? ' active' : ''}`} onClick={() => { setError(''); setF({ ...form, kind }); }}>{label}</button>
            ))}
          </div>
          <p className={`set-status${turn?.set ? ' ok' : ''}`}>{turn?.set ? T.has : T.none}</p>
          {cf ? (
            <>
              <label className="auth-field">
                <span className="auth-label">{T.cf_key}</span>
                <input type="text" autoComplete="off" spellCheck={false} autoCapitalize="none" name="keyId"
                  value={form.keyId} onChange={(e) => setF({ ...form, keyId: e.target.value })} aria-invalid={!!error} />
              </label>
              <label className="auth-field">
                <span className="auth-label">{T.cf_token}</span>
                <input type="password" autoComplete="new-password" spellCheck={false} name="token" placeholder={turn?.set && turn.kind === 'cloudflare' ? T.secret_keep : ''}
                  value={form.token} onChange={(e) => setF({ ...form, token: e.target.value })} aria-invalid={!!error} />
              </label>
              <p className="set-hint">{T.keep_hint}</p>
              <p className="set-hint">{T.cf_hint}</p>
            </>
          ) : (
            <>
              <label className="auth-field">
                <span className="auth-label">{T.url}</span>
                <input type="text" autoComplete="off" spellCheck={false} autoCapitalize="none" placeholder="turn:turn.example.org:3478" name="url"
                  value={form.url} onChange={(e) => setF({ ...form, url: e.target.value })} aria-invalid={!!error} />
              </label>
              <label className="auth-field">
                <span className="auth-label">{T.secret}</span>
                <input type="password" autoComplete="new-password" spellCheck={false} name="secret" placeholder={turn?.set && turn.kind === 'coturn' ? T.secret_keep : ''}
                  value={form.secret} onChange={(e) => setF({ ...form, secret: e.target.value })} aria-invalid={!!error} />
              </label>
              <p className="set-hint">{T.keep_hint}</p>
            </>
          )}
          <div className="auth-error" role="alert" aria-live="assertive">{error}</div>
          <div className="set-row">
            <button type="submit" className="save-btn set-submit"
              disabled={busy || (cf ? !form.keyId.trim() || (!(turn?.set && turn.kind === 'cloudflare') && !form.token.trim()) : !form.url.trim() || (!(turn?.set && turn.kind === 'coturn') && !form.secret))}>{busy ? t.saving : t.set_save}</button>
            {turn?.set && <button type="button" className="meta-status-btn subtle" disabled={busy}
              onClick={async () => { if (await confirmDialog({ title: T.remove_q, text: T.remove_text, confirmLabel: T.remove, danger: true })) save(''); }}>{T.remove}</button>}
          </div>
        </form>
      )}
      {turn?.set && <PathCheck t={t} variant="settings" owner source={() => fetch('/api/settings/together/ice').then((r) => r.json())} />}
    </section>
  );
};

// Что задаётся только на сервере (.env) и почему: порты, папки, ключ шифрования. Только посмотреть: значения секретов
// сюда не приходят — только «задан» и откуда. d — ответ /api/settings/server (его спрашивает AboutTab)
const ServerFacts = ({ t, d }) => {
  if (!d) return null;
  const S = t.set_server;
  const rows = [
    ['GAME_PORT', d.gamePort, S.gamePort],
    ['GAME_ORIGIN', d.gameOrigin || S.unset, S.gameOrigin],
    ['TRUST_PROXY', d.trustProxy === false ? S.off : String(d.trustProxy), S.trustProxy],
    ['GAME_ISOLATION', d.isolation ? S.on : S.off, S.isolation],
    ['GAMES_DIR', d.gamesDir, S.gamesDir],
    ['INBOX_DIR', d.inboxDir, S.inboxDir],
    ['SECRETS_KEY', d.secretsKey === 'env' ? S.secretsEnv : S.secretsFile, S.secretsKey],
    ['SESSION_SECRET', d.sessionSecret === 'env' ? S.sessionEnv : S.sessionDb, S.sessionSecret],
    ['REDIS_URL', d.redis ? 'Redis' : S.memory, S.redis],
    ['OCR_URL', d.ocr ? S.set : S.unset, S.ocr],
    ...(d.offline ? [['OFFLINE', S.on, S.offline]] : []),
  ];
  return (
    <details className="set-terms set-server">
      <Summary>{S.title}</Summary>
      <p className="set-hint">{S.intro}</p>
      <dl className="set-server-list">
        {rows.map(([k, v, why]) => (
          <div key={k}>
            <dt><code>{k}</code> <span>{v}</span></dt>
            <dd>{why}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
};

const AboutTab = ({ t, lang, info, setInfo, showToast, up, setUp }) => {
  const [open, setOpen] = useState(null);
  // Настройки сервера: для «Как задано на сервере» и ссылки на исходники ядра игр XP / VX / VX Ace (GPL) на адресе игр
  const [srv, setSrv] = useState(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/settings/server').then((r) => (r.ok ? r.json() : null)).then((x) => { if (alive) setSrv(x); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const coreSource = coreSourceUrl(srv);
  const check = info?.options?.update_check;
  // Помощника сохранили или убрали, проверку включили — «О программе» спрашивает заново: кнопка или команда
  const recheck = () => fetch('/api/settings/update').then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setUp(d); }).catch(() => {});
  const [checkBusy, setCheckBusy] = useState(false);
  const toggleCheck = async (on) => {
    setCheckBusy(true);
    try { setInfo(await post('/api/settings/options', { name: 'update_check', value: on })); recheck(); } catch (err) { showToast(errorText(t, err), 'error'); } finally { setCheckBusy(false); }
  };
  return (
    <>
      <section className="set-section">
        <div className="set-about-brand"><BrandMark size={48} /><span>Mimikin</span></div>
        <p className="set-hint">{t.subtitle}</p>
        <p className="set-status">{info ? t.set_version(info.version) : '…'}</p>
        <UpdateBlock t={t} lang={lang} up={up} setUp={setUp} showToast={showToast} />
        <div className="set-row">
          <a className="set-ext" href={`${REPO}/blob/main/CHANGELOG.md`} target="_blank" rel="noopener noreferrer">{t.set_changes} <IconExternal /></a>
          <a className="set-ext" href={REPO} target="_blank" rel="noopener noreferrer">GitHub <IconExternal /></a>
          {coreSource && <a className="set-ext" href={coreSource} target="_blank" rel="noopener noreferrer">{t.set_core_source} <IconExternal /></a>}
        </div>
      </section>
      <div className="svc-items">
        {check && (
          // Без интернета (OFFLINE=1) проверка не идёт, что бы ни стояло, — так и показываем
          <ServiceRow id="check" open={open} setOpen={setOpen} name={t.set_update.check_title} desc={t.set_update.check_desc}
            state={up?.offline ? ['off', t.set_row_state.files_off] : check.value ? ['ok', t.set_row_state.files_on] : ['off', t.set_row_state.files_off]}>
            {up?.offline ? <p className="set-hint">{t.set_server.offline}</p> : check.fromEnv
              ? <p className="set-status ok">{t.set_option_env(check.value ? t.set_row_state.files_on : t.set_row_state.files_off)}</p>
              : <Toggle checked={check.value} onChange={toggleCheck} busy={checkBusy} label={t.set_update.check_title} hint={t.set_update.check_hint} t={t} />}
          </ServiceRow>
        )}
        <ServiceRow id="updater" open={open} setOpen={setOpen} name={t.set_updater.title} desc={t.set_updater.desc}
          state={info?.updater?.set ? ['ok', info.updater.fromEnv ? t.set_row_state.env : t.set_row_state.on] : ['off', t.set_row_state.off]}>
          <UpdaterField t={t} lang={lang} info={info} setInfo={setInfo} showToast={showToast} onSaved={recheck} />
        </ServiceRow>
      </div>
      <ServerFacts t={t} d={srv} />
      <DevChecks t={t} info={info} setInfo={setInfo} showToast={showToast} />
    </>
  );
};

// Строка состояния под названием раздела: [текст, тон]. Считается из того, что окно уже получило (/api/settings,
// проверка обновлений) и что вкладки сами сообщили о себе (корзина, копия) — своих запросов на это нет. Данных нет —
// и строки нет: «…» в оглавлении ничего не говорит. Тон: '' обычный, 'bad' ошибка, 'new' есть что открыть
const SOURCE_KEYS = ['scraper'];
const TL_KEYS = TL_SERVICES.map(([name]) => name);
const stateLines = ({ t, lang, info, up, box, trash, backupAt, copies, people, jobs, scan, privacy, me, taste, others }) => {
  const S = t.set_state;
  // Ничего не подключено — строки нет, а не «0 из 5»: всё работает и без этих служб, и заголовок группы говорит об этом один раз
  const connected = (keys, line) => {
    const n = keys.filter((k) => info?.[k]?.set).length;
    return n ? [line(n, keys.length)] : undefined;
  };
  // Под названием — только состояние, а не то, что и так написано в названии
  const out = {};
  // Замок включён у этого устройства и у человека есть PIN (PrivacySettings: lockOn)
  if (privacy?.lock && me?.pin) out.lock = [S.lock_on(t.priv.idle_n(privacy.idle))];
  // «Для других»: кем видят человека; выключено — так и сказано (имя тогда не важно)
  if (others) out.others = [others.visible ? S.others(others.name || others.fallback) : S.others_off];
  // Вкус ленты: число отметок; «не запоминаю» — в строке, даже когда отметок нет
  if (taste) {
    const W = t.taste;
    const line = taste.remember ? (taste.total ? W.marks(taste.total) : '') : `${W.off}${taste.total ? `, ${W.marks(taste.total)}` : ''}`;
    if (line) out.taste = [line];
  }
  if (people > 0) out.people = [S.people(people)];
  if (scan) out.scan = [scan.on ? S.scan_on : S.scan_off];
  if (info) {
    const n = SOURCE_KEYS.filter((k) => info?.[k]?.set).length;
    if (n) out.sources = [S.sources(n, SOURCE_KEYS.length)];
    out.translate = connected(TL_KEYS, S.translate);
    if (info.llm?.set) out.llm = [S.llm_on];
    out.downloads = box?.error ? [S.downloads_bad(t.set_secret.seedbox.title), 'bad'] : connected(['myjd', 'seedbox'], S.downloads);
    if (info.telegram?.set) out.notify = [S.notify_on];
    if (info.together?.status === 'on') out.together = [info.turn?.set ? t.set_together.state_turn : t.set_together.state_on];
  }
  // Новейшая ежедневная копия; нет данных о копиях (не владелец, сервер не ответил) — время последней отправки в Telegram.
  // Неудачная копия или проверка важнее времени: строка красная
  const copyAt = copies?.copies?.[0]?.at || backupAt;
  // Проверка без единой копии (новая установка) — не провал: «Копий ещё нет» уже сказано на вкладке
  const checkBad = copies?.check?.ok === false && copies.check.why !== 'no-copies';
  if (copies && (copies.last?.ok === false || checkBad)) out.backup = [copies.last?.ok === false ? S.backup_fail : S.backup_check_fail, 'bad'];
  else if (copyAt > 0) {
    const d = new Date(copyAt);
    const time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
    out.backup = [d.toDateString() === new Date().toDateString() ? S.backup_today(time) : S.backup_at(d.toLocaleDateString(lang, { day: 'numeric', month: 'short' }), time)];
  }
  if (trash != null) out.trash = [trash ? S.trash(trash) : S.trash_none];
  // «Задачи»: ошибка важнее «идёт»; ни того ни другого — строки нет
  if (jobs?.error) out.jobs = [S.jobs_error(jobs.error), 'bad'];
  else if (jobs?.running) out.jobs = [S.jobs_running(jobs.running)];
  if (up?.newer) out.about = [S.about_new(up.latest), 'new'];
  return out;
};

// Вид окна. Решает JS, а не только CSS: от вида зависит, что вообще на экране — список разделов или раздел, — и есть ли у раздела
// своя запись в истории. 'desk' — компьютер и планшет: оглавление слева, раздел справа. 'phone' — узкий экран (и узкое окно компьютера):
// список разделов, раздел открывается своим экраном. 'land' — телефон лёжа: в высоту нет места на список над разделом, поэтому
// список слева, раздел справа, во весь экран. Лёжа — только сенсорный экран: низкое окно компьютера остаётся окном с оглавлением
const NARROW = '(max-width: 700px)';
const LAND = '(min-width: 701px) and (max-height: 500px) and (hover: none) and (pointer: coarse)';
const layoutNow = () => (window.matchMedia(NARROW).matches ? 'phone' : window.matchMedia(LAND).matches ? 'land' : 'desk');
const onLayout = (fn) => {
  const media = [NARROW, LAND].map((q) => window.matchMedia(q));
  media.forEach((m) => m.addEventListener('change', fn));
  return () => media.forEach((m) => m.removeEventListener('change', fn));
};

// Две части: «Моё» — то, что каждый настраивает для себя, и «Сервер» — настройки библиотеки. Было шесть категорий и 19 разделов, и
// личное лежало вперемешку с серверным; теперь 13 разделов, обе части видны сразу. Человеку (не владельцу) доступны OWN_TABS — вся
// часть «Моё»; остальное — настройки библиотеки, и сервер их ему не отдаёт (api/src/utils/access.js). Шесть бывших разделов стали
// частями других (SETTINGS_ALIAS в settingsSearch.js): старые ключи ведут к разделу-хозяину и прокручивают к своей части
const CATEGORIES = [
  ['mine', IconYou, ['account', 'look', 'others', 'lock', 'shown']],
  ['server', IconServer, ['people', 'backup', 'sources', 'translate', 'llm', 'scan', 'downloads', 'jobs']],
];
const OWN_TABS = ['account', 'look', 'others', 'lock', 'shown'];
// Значки частей (taste, trash…) остаются: ими помечены найденные строки этих частей
const ROW_ICONS = { look: IconTune, others: IconTogether, lock: IconLockLine, shown: IconEyeLine, taste: IconTasteFrame, people: IconPeople, backup: IconArchive, trash: IconTrash, scan: IconImage, sources: IconPlug,
  translate: IconTranslate, llm: IconSpark, downloads: IconSignal, notify: IconBell, together: IconPlayTogether, jobs: IconQueue, journal: IconJournal, about: IconInfo };
// Части раздела-хозяина по порядку: { backup: ['trash'], downloads: ['notify', 'together'], … }
const PARTS = Object.entries(SETTINGS_ALIAS).reduce((m, [part, host]) => ({ ...m, [host]: [...(m[host] || []), part] }), {});
// Заголовок части: черта сверху и название бывшего раздела. По data-part окно прокручивает к части, когда ведут к её старому ключу
const PartHead = ({ t, part }) => <h3 className="set-part" data-part={part} id={`set-part-${part}`}>{t[`set_tab_${part}`]}</h3>;

// Строка видна в своей прокрутке целиком; нет — встаёт в середину. scrollIntoView сдвинул бы заодно и окно вокруг
const reveal = (box, el) => {
  if (!box || !el) return;
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
};
// Строка встаёт к верхнему краю своей прокрутки, gap — отступ от края (заголовок части, к которой привели)
const toTop = (box, el, gap) => {
  if (box && el) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - gap;
};

// Что на странице раздела называют строкой, и что подсвечивается целиком, когда к ней ведёт поиск
// .blk-sum-name — «Всегда запрещено»: свёрнутая строка, у которой в summary ещё и числа
const FIND_NODES = '.set-title, .set-label, .set-subtitle, .svc-item-name, .auth-label, summary, h3, h4, .blk-sum-name';
const FIND_ROW = '.set-toggle, .svc-item, .set-checks-choice, details, .auth-field, .set-line';

// Поле «Найти настройку» и список найденного. Список встаёт на место раздела (компьютер) или оглавления (телефон)
const FindBox = ({ t, query, setQuery, onEnter }) => (
  <div className="set-find">
    <span className="set-find-ico" aria-hidden="true"><IconSearch /></span>
    <input type="search" className="set-find-input" value={query} placeholder={t.set_find.label} aria-label={t.set_find.label}
      autoComplete="off" spellCheck={false} onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); }
        // Первое Escape стирает запрос, а окно остаётся
        if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); }
      }} />
    {query && <button type="button" className="set-find-clear" aria-label={t.set_find.clear} data-tip={t.set_find.clear} onClick={() => setQuery('')}><IconClose /></button>}
  </div>
);

const FindResults = ({ t, found, query, where, onPick }) => (
  <div className="set-hits" role="region" aria-label={t.set_find.label} aria-live="polite">
    <p className="set-hits-count">{found.length ? t.set_find.count(found.length) : t.set_find.none}</p>
    {found.length > 0 && (
      <ul className="set-hits-list">
        {found.map((hit, at) => {
          const range = markRange(hit.label, query);
          const Mark = ROW_ICONS[hit.part || hit.sec];
          return (
            <li key={`${hit.part || hit.sec}|${hit.label}`}>
              <button type="button" className={`set-hit${at === 0 ? ' first' : ''}`} onClick={(e) => onPick(hit, e)}>
                <span className="set-hit-ico" aria-hidden="true">{Mark ? <Mark /> : <IconYou />}</span>
                <span className="set-hit-text">
                  <span className="set-hit-name">
                    {range ? <>{hit.label.slice(0, range[0])}<mark>{hit.label.slice(range[0], range[1])}</mark>{hit.label.slice(range[1])}</> : hit.label}
                  </span>
                  <small className="set-hit-where">{where(hit)}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    )}
  </div>
);

// «Настройки» — одно окно со всем, что меняют редко: раньше это были отдельные пункты меню
// (копия, Telegram), язык в подвале меню, а ключ и пароль — только в .env на сервере.
// На компьютере слева две части, «Моё» и «Сервер», обе раскрыты: разделы на золотой нити, название части прилипает к верху, когда
// листаешь. Справа — раздел: прокручивается он один, заголовок окна и крестик стоят на месте. Сверху поиск.
// На телефоне — сначала список разделов во всю ширину (значок, название, состояние), раздел открывается своим экраном со строкой
// «‹ Настройки» наверху: раньше оглавление в две колонки стояло над разделом, и раздел оказывался под нижним краем. Лёжа — список
// и раздел рядом.
// tab — с какого раздела открыть; 'list' — из меню, без раздела: на телефоне — список, на компьютере — «Вид и игра»
const SettingsModal = ({ tab: initialTab = 'look', t, lang, onLangChange, socket, showToast, onLogout, leaving, onRestoreTrash, onLibraryChanged, onShowKeys, onOpenAudit, tags, me, onMe, onClose, above = false }) => {
  // Владелец видит все разделы; остальные люди — свои (OWN_TABS)
  const owner = isOwner();
  const oth = useOthers();
  const fromMenu = initialTab === 'list';
  // «general» — прежнее имя раздела, которым могут открывать старые ссылки; 'together', 'journal' и другие бывшие разделы ведут к
  // разделу-хозяину и к своей части в нём (settingsOpening, SETTINGS_ALIAS)
  const opening = settingsOpening(initialTab, { owner, own: OWN_TABS });
  const [tab, setTab] = useState(opening.tab);
  // Часть, к которой прокрутить после перехода: { key, n } — n отличает повторный переход к той же части
  const [part, setPart] = useState(opening.part);
  // Открыт ли раздел своим экраном (телефон). Из меню — список; у человека он короткий, и он сразу попадает в раздел, а
  // «‹ Настройки» ведёт к списку. По ссылке на раздел (аватар в шапке, «Открыть «Нейросеть»», «Загрузки» из «Найти») — сам раздел
  const [open, setOpen] = useState(!fromMenu || !owner);
  const layout = useSyncExternalStore(onLayout, layoutNow);
  const phone = layout === 'phone';
  const land = layout === 'land';
  const desk = layout === 'desk';
  const screen = phone && open;
  // Главный список разделов на телефоне: своя прилипающая строка с крестиком, как у экрана раздела
  const listBar = phone && !open;
  const [info, setInfo] = useState(null);
  // Токен бота сменили — панель Telegram перечитывает своё состояние
  const [tgRev, setTgRev] = useState(0);
  const contentRef = useRef(null);
  const navRef = useRef(null);
  const headRef = useRef(null);
  const listHeadRef = useRef(null);
  const barRef = useRef(null);
  const panelRef = useRef(null);
  const paneRef = useRef(null);
  const [closing, close] = useClosing(onClose);
  useLayer(contentRef, close);

  // Раздел своим экраном — свой слой: Escape и жест «назад» сначала возвращают к списку, окно закрывает только крестик.
  // Фокус ведём сами (ниже): на название раздела и обратно на его строку
  const listTop = useRef(null);
  const backTo = useRef(null);
  const [came, setCame] = useState(null);
  // Куда едет экран на телефоне: 'in' — в раздел (приезжает справа), 'back' — к списку (возвращается слева). Только после нажатия:
  // окно, открытое сразу на разделе, ничего не двигает. Остальное — CSS (windows.css, .slide-in / .slide-back)
  const [slide, setSlide] = useState(null);
  // Поиск: query — что набрано; aim — строка, к которой привёл найденный пункт (её надо найти на странице и подсветить)
  const [query, setQuery] = useState('');
  const [aim, setAim] = useState(null);
  // Двойное нажатие по строке: первое открывает раздел, а второе попало бы в то, что встало на место строки (кнопка
  // языка, строка службы). Многие жмут дважды, а iPhone второе нажатие не съедает. Глушим нажатие рядом с открывшим
  // и сразу за ним; нажатие в другом месте проходит. Клавиша (detail 0) не в счёт: у неё нет места на экране
  const opened = useRef(null);
  // key — раздел или бывший раздел (часть): тогда открывается хозяин и окно прокручивает к части
  const go = (key, e) => {
    if (phone && !open) {
      listTop.current = contentRef.current?.scrollTop ?? 0;
      opened.current = e?.detail ? { at: e.timeStamp, x: e.clientX, y: e.clientY } : null;
    }
    if (phone && !open) setSlide('in');
    const host = SETTINGS_ALIAS[key];
    setTab(host || key);
    setPart(host ? (p) => ({ key, n: (p?.n || 0) + 1 }) : null);
    setOpen(true);
  };
  // mousedown тоже: иначе второе нажатие по полю ввода поставило бы в него фокус и подняло клавиатуру
  const secondTap = (e) => {
    const o = opened.current;
    if (!o || e.timeStamp - o.at > 400 || Math.hypot(e.clientX - o.x, e.clientY - o.y) > 40) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const back = () => {
    backTo.current = tab;
    setSlide('back');
    setOpen(false);
    setCame({ key: tab });
  };
  useLayer(contentRef, back, { active: screen, focus: false });

  // Новая версия — мимик у «О программе». Сервер спрашивает GitHub не чаще раза в 6 часов
  const [up, setUp] = useState(null);
  const [box, setBox] = useState(null);
  const [trash, setTrash] = useState(null);
  const [backupAt, setBackupAt] = useState(0);
  // Новейшая ежедневная копия и итоги последних копии и проверки ({ at, bad }) — строка под «Копиями»; вкладка обновляет её сама
  const [copies, setCopies] = useState(null);
  // Разбор картинок включён или нет — строка под «Разбором»; сервер без разбора ответит пусто — строки нет
  const [scan, setScan] = useState(null);
  // Сколько людей в библиотеке (без удалённых, главный администратор в счёте) — строка под «Пользователями». Список меняют
  // и другие устройства: событие people-changed
  const [people, setPeople] = useState(0);
  // Итоги вкладки «Задачи» (сколько идёт, сколько с ошибкой) — строка под ней в списке на телефоне. Берём один раз при открытии
  // окна, дальше их обновляет сама вкладка, пока открыта
  const [jobsTotals, setJobsTotals] = useState(null);
  const privacy = usePrivacy();
  // Вкус ленты: сводка журнала — строка под разделом в списке; у каждого человека своя, поэтому берём не только владельцу.
  // Страница раздела обновляет её сама (TasteSettings). Без «По вкусу» (framePicks.js) части нет — и сводку не спрашиваем
  const [taste, setTaste] = useState(null);
  useEffect(() => {
    if (!FRAME_PICKS) return undefined;
    let alive = true;
    fetch('/api/taste').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setTaste((n) => n ?? d); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!owner) return undefined;
    let alive = true;
    fetch('/api/settings/jobs').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d?.totals) setJobsTotals((n) => n ?? d.totals); }).catch(() => {});
    return () => { alive = false; };
  }, [owner]);
  useEffect(() => {
    if (!owner) return undefined;
    let alive = true;
    readAnalysis().then((d) => { if (alive && d) setScan(d); }, () => {});
    return () => { alive = false; };
  }, [owner]);
  useEffect(() => {
    if (!owner) return undefined;
    let alive = true;
    const count = () => fetch('/api/users').then((r) => (r.ok ? r.json() : [])).then((d) => { if (alive && Array.isArray(d)) setPeople(d.filter((p) => p.state !== 'removed').length); }).catch(() => {});
    count();
    socket?.on('people-changed', count);
    return () => { alive = false; socket?.off('people-changed', count); };
  }, [owner, socket]);
  useEffect(() => {
    if (!owner) return undefined;
    let alive = true;
    fetch('/api/settings').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setInfo(d); }).catch(() => {});
    fetch('/api/settings/update').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setUp(d); }).catch(() => {});
    return () => { alive = false; };
  }, [owner]);
  // Число игр в корзине (без подсчёта размеров — тот только во вкладке) и время последней копии (её сообщает Telegram):
  // без них строки под «Корзиной» и «Копиями» были бы пустыми, пока не зайдёшь во вкладку
  const tgSet = !!info?.telegram?.set;
  useEffect(() => {
    if (!owner) return undefined;
    let alive = true;
    fetch('/api/backup/copies').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setCopies(d); }).catch(() => {});
    fetch('/api/games/trash?count=1').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && typeof d?.count === 'number') setTrash((n) => n ?? d.count); }).catch(() => {});
    return () => { alive = false; };
  }, [owner]);
  useEffect(() => {
    if (!tgSet) return undefined;
    let alive = true;
    fetch('/api/telegram').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d?.backupAt) setBackupAt((at) => at || d.backupAt); }).catch(() => {});
    return () => { alive = false; };
  }, [tgSet]);
  // Seedbox отвечает из памяти сервера, в сеть не ходит; спрашиваем, только если он задан, — ради «Ошибка у Seedbox»
  const boxSet = !!info?.seedbox?.set;
  useEffect(() => {
    if (!boxSet) return undefined;
    let alive = true;
    fetch('/api/settings/seedbox').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setBox(d); }).catch(() => {});
    return () => { alive = false; };
  }, [boxSet]);

  // Прокрутка — до того, как экран нарисован, иначе мелькнул бы раздел с середины или список с верха. Открыли раздел — он с начала;
  // вернулись — список там же, где был, и строка, из которой вышли, на виду (пришли по ссылке — списка ещё не видели, строка встаёт в середину)
  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!phone || !root) return;
    if (open) { root.scrollTop = 0; return; }
    if (!backTo.current) return;
    root.scrollTop = listTop.current ?? 0;
    reveal(root, root.querySelector(`.settings-row[data-key="${backTo.current}"]`));
  }, [phone, open, tab]);
  // Лёжа раздел справа листается сам: новый — с начала, а его строка слева — на виду. На компьютере листается один раздел (окно
  // и оглавление стоят): новый встаёт с начала, а выбранный пункт оглавления — на виду, если оно не влезло в низкое окно
  useLayoutEffect(() => {
    if (desk) {
      if (paneRef.current) paneRef.current.scrollTop = 0;
      reveal(navRef.current, navRef.current?.querySelector('.settings-tab.active'));
      return;
    }
    if (!land) return;
    if (panelRef.current) panelRef.current.scrollTop = 0;
    reveal(navRef.current, navRef.current?.querySelector('.settings-row.on'));
  }, [desk, land, tab]);
  // Привели к части раздела (бывшему разделу: «Открыть в Журнале», «Играть вместе» из окна связи) — её заголовок встаёт наверх.
  // Части выше грузятся сами и растут (задачи, копии): две секунды заголовок держим наверху, пока человек не листнул сам
  useEffect(() => {
    if (!part || SETTINGS_ALIAS[part.key] !== tab) return undefined;
    const scroller = desk ? paneRef.current : land ? panelRef.current : phone && open ? contentRef.current : null;
    if (!scroller) return undefined;
    // На телефоне сверху прилипает строка «‹ Настройки» — заголовок встаёт под ней
    const gap = phone ? (barRef.current?.offsetHeight || 52) + 12 : 12;
    const align = () => toTop(scroller, panelRef.current?.querySelector(`[data-part="${part.key}"]`), gap);
    align();
    const timer = setInterval(align, 100);
    const evs = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    let end = 0;
    const stop = () => { clearInterval(timer); clearTimeout(end); evs.forEach((ev) => scroller.removeEventListener(ev, stop)); };
    end = setTimeout(stop, 2000);
    evs.forEach((ev) => scroller.addEventListener(ev, stop, { passive: true }));
    return stop;
  }, [part, tab, desk, land, phone, open]);
  // Фокус: открыли раздел — на его название (экранный диктор начнёт с него), вернулись — на строку раздела. После слоёв (useLayer
  // выше): окно должно успеть запомнить, откуда его открыли, — туда фокус вернётся, когда его закроют
  useEffect(() => {
    if (!phone) return;
    if (open) { headRef.current?.focus({ preventScroll: true }); return; }
    const key = backTo.current;
    backTo.current = null;
    if (key) contentRef.current?.querySelector(`.settings-row[data-key="${key}"]`)?.focus({ preventScroll: true });
  }, [phone, open, tab]);
  // Строка, из которой вернулись, отмечена чертой ненадолго: это «я был здесь», а не «выбрано»
  useEffect(() => {
    if (!came) return undefined;
    const timer = setTimeout(() => setCame(null), 1600);
    return () => clearTimeout(timer);
  }, [came]);
  // Название раздела ушло под строку «‹ Настройки» — оно появляется в ней самой. Следит браузер, не прокрутка
  const [titledAt, setTitledAt] = useState(null);
  useEffect(() => {
    const head = screen ? headRef.current : listBar ? listHeadRef.current : null;
    const root = contentRef.current;
    if (!head || !root || typeof IntersectionObserver === 'undefined') return undefined;
    const mark = screen ? tab : 'list';
    const io = new IntersectionObserver(([e]) => setTitledAt(e.isIntersecting ? null : mark), { root, rootMargin: `-${barRef.current?.offsetHeight || 52}px 0px 0px 0px` });
    io.observe(head);
    return () => io.disconnect();
  }, [screen, listBar, tab]);
  const titled = (screen && titledAt === tab) || (listBar && titledAt === 'list');

  // Части и их разделы; человеку — только его. Часть одна (у человека — только «Моё») — её название над списком не нужно
  const cats = CATEGORIES.map(([id, Mark, keys]) => ({ id, Mark, name: t.set_cat[id], tabs: keys.filter((k) => owner || OWN_TABS.includes(k)).map((k) => [k, tabName(t, k)]) }))
    .filter((c) => c.tabs.length);
  const oneCat = cats.length < 2;
  const tabs = cats.flatMap((c) => c.tabs);
  const catOf = (key) => cats.find((c) => c.tabs.some(([k]) => k === key));
  const lines = stateLines({ t, lang, info, up, box, trash, backupAt, copies, people, jobs: jobsTotals, scan, privacy, me, taste, others: oth.fallback || oth.name ? oth : null });
  // У «Моего профиля» состояние — кто вошёл: имя и роль
  const ownLine = (key) => (key === 'account' ? (me ? [t.set_state.account(me.name, !!me.isOwner)] : undefined) : lines[key]);
  // У раздела с частями ошибка любой части важнее всего (красная строка), потом своя строка, потом новость части (новая версия из
  // «О программе» — у «Состояния»). Обычная строка части — только у «Что показывать»: своей строки у него нет, а вкус ленты — его часть
  const lineOf = (key) => {
    const own = ownLine(key);
    const parts = (PARTS[key] || []).map(ownLine).filter(Boolean);
    return [own, ...parts].find((l) => l?.[1] === 'bad') || own || parts.find((l) => l[1] === 'new') || (key === 'shown' ? parts[0] : undefined);
  };
  const label = tabs.find(([key]) => key === tab)?.[1];
  const here = lineOf(tab);
  const closeBtn = <button type="button" className="modal-close" aria-label={t.close} data-tip={t.close} onClick={close}><IconClose /></button>;
  const markOf = (key, size = 26) => {
    if (key === 'account') return <PersonMark person={me} size={size} crown={false} />;
    const Mark = ROW_ICONS[key];
    return <Mark />;
  };

  // Поиск: названия строк из locales; нашлось — идём в раздел и подсвечиваем строку (эффект ниже)
  const visible = tabs.map(([key]) => key).join();
  const index = buildSettingsIndex(t, new Set(visible.split(',')), owner);
  const found = query.trim() ? searchSettings(index, query, (key) => tabName(t, key)) : null;
  // Где строка: часть окна (если их две), раздел и часть раздела — кроме случая, когда строка и есть эта часть
  const where = (hit) => [!oneCat && catOf(hit.sec)?.name, tabName(t, hit.sec), hit.part && hit.label !== t[`set_tab_${hit.part}`] && t[`set_tab_${hit.part}`]].filter(Boolean).join(', ');
  const pick = (hit, e) => {
    setQuery('');
    go(hit.sec, e);
    // Название самого раздела на странице не стоит: подсвечивать нечего. Название части стоит — заголовком части
    if (hit.label !== tabName(t, hit.sec)) setAim({ label: hit.label, key: hit.sec });
  };
  useEffect(() => {
    if (!aim) return undefined;
    let tries = 0;
    let timer;
    let keep;
    let target = null;
    // Человек сам листает или нажимает — к строке больше не возвращаем
    const drop = () => clearInterval(keep);
    const HANDS = ['wheel', 'pointerdown', 'keydown'];
    const seek = () => {
      // Спрятанный заголовок (повтор заголовка части) не в счёт: к нему не прокрутить. Строка в свёрнутом блоке — в счёт, блок раскроем
      const node = [...(panelRef.current?.querySelectorAll(FIND_NODES) || [])]
        .find((n) => n.textContent.trim() === aim.label.trim() && (n.getClientRects().length || n.closest('details:not([open])')));
      if (node) {
        // Строка в свёрнутом блоке («Для проверки», «Как задано на сервере») — сперва раскрыть его, иначе подсвечивать нечего
        const fold = node.closest('details');
        if (fold && !fold.open) fold.open = true;
        // «Всегда запрещено» раскрыт — длинный; подсвечиваем его строку, а не весь список
        target = (node.matches('.blk-sum-name') && node.closest('summary')) || node.closest(FIND_ROW) || node;
        const scroller = land ? panelRef.current : phone ? contentRef.current : paneRef.current;
        reveal(scroller, target);
        target.classList.add('set-found');
        // Блоки выше ещё ждут сервер и потом подрастают (список копий над «Корзиной») — строка уезжала с экрана: пока она
        // подсвечена и высота прокрутки меняется, показываем её снова
        let tall = scroller?.scrollHeight;
        keep = setInterval(() => {
          if (!target.isConnected || scroller?.scrollHeight === tall) return;
          tall = scroller.scrollHeight;
          reveal(scroller, target);
        }, 100);
        for (const ev of HANDS) window.addEventListener(ev, drop, { capture: true, passive: true });
        timer = setTimeout(() => { drop(); target.classList.remove('set-found'); setAim(null); }, 2600);
        return;
      }
      // Строка рисуется, когда ответил сервер: ждём её до двух секунд
      if (++tries < 20) timer = setTimeout(seek, 100); else setAim(null);
    };
    timer = setTimeout(seek, 60);
    return () => {
      clearTimeout(timer);
      drop();
      for (const ev of HANDS) window.removeEventListener(ev, drop, { capture: true });
      target?.classList.remove('set-found');
    };
  }, [aim, land, phone]);
  const findBox = <FindBox t={t} query={query} setQuery={setQuery} onEnter={() => { if (found?.[0]) pick(found[0]); }} />;
  const hits = found && <FindResults t={t} found={found} query={query} where={where} onPick={pick} />;

  // Содержимое раздела — одно на все виды окна
  const panel = (
    <div ref={panelRef} className="settings-panel" role={desk ? 'tabpanel' : undefined} data-tab={tab} aria-labelledby={desk ? `set-tab-${tab}` : undefined}>
      {tab === 'look' && <LookTab t={t} lang={lang} onLangChange={onLangChange} onShowKeys={onShowKeys} me={me} owner={owner} showToast={showToast} />}
      {tab === 'account' && <AccountTab t={t} lang={lang} socket={socket} onLogout={onLogout} leaving={leaving} showToast={showToast} me={me} onMe={onMe} />}
      {tab === 'others' && <OthersSettings t={t} showToast={showToast} me={me} />}
      {tab === 'lock' && <LockTab t={t} showToast={showToast} me={me} onMe={onMe} />}
      {/* Разделы с частями: часть — бывший раздел под своим заголовком (PartHead), в конце раздела-хозяина */}
      {tab === 'shown' && (
        <>
          <ShownTab t={t} owner={owner} showToast={showToast} tags={tags} />
          {FRAME_PICKS && (
            <>
              <PartHead t={t} part="taste" />
              <TasteSettings t={t} lang={lang} showToast={showToast} onSum={setTaste} />
            </>
          )}
        </>
      )}
      {tab === 'people' && owner && <AccountsPanel t={t} showToast={showToast} socket={socket} onMe={onMe} onChanged={onLibraryChanged} goProfile={() => setTab('account')} goOthers={() => setTab('others')} />}
      {tab === 'downloads' && owner && (
        <>
          <DownloadsTab t={t} lang={lang} info={info} setInfo={setInfo} showToast={showToast} />
          <PartHead t={t} part="notify" />
          <TelegramPanel key={tgRev} t={t} lang={lang} socket={socket} showToast={showToast} onBackupAt={setBackupAt} />
          <SecretField t={t} name="telegram" info={info} setInfo={setInfo} showToast={showToast} secretInput
            title={t.set_secret.telegram.title} text={t.set_secret.telegram.text}
            check={(v) => /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(v)} onSaved={() => setTgRev((n) => n + 1)} />
          <SecretField t={t} name="watchdog" info={info} setInfo={setInfo} showToast={showToast} secretInput
            title={t.set_secret.watchdog.title} text={t.set_secret.watchdog.text} check={(v) => /^https?:\/\/\S+$/.test(v)} />
          {info?.watchdog?.set && <WatchdogCheck t={t} showToast={showToast} />}
          {/* Порог читает только бот (telegram.js): без него поле ничего не делает */}
          {tgSet && (
            <section className="set-section">
              <OptionNumber t={t} info={info} setInfo={setInfo} showToast={showToast} name="disk_warn_gb" label={t.set_option.disk_warn_gb} hint={t.set_option.disk_warn_gb_hint} />
            </section>
          )}
          <PartHead t={t} part="together" />
          <TogetherTab t={t} lang={lang} info={info} setInfo={setInfo} showToast={showToast} />
        </>
      )}
      {tab === 'backup' && owner && (
        <>
          <BackupTab t={t} lang={lang} onLibraryChanged={onLibraryChanged} info={info} setInfo={setInfo} showToast={showToast} onBackupAt={setBackupAt} onToLibrary={close} onCopies={setCopies} />
          <PartHead t={t} part="trash" />
          <TrashTab t={t} lang={lang} onRestore={onRestoreTrash} onErased={onLibraryChanged} onCount={setTrash} short={!land} />
        </>
      )}
      {tab === 'scan' && owner && (
        <>
          <ScanTab t={t} lang={lang} showToast={showToast} />
          <PartHead t={t} part="rigs" />
          <RigLibs t={t} showToast={showToast} />
        </>
      )}
      {tab === 'sources' && owner && <SourcesTab t={t} lang={lang} info={info} setInfo={setInfo} showToast={showToast} />}
      {tab === 'translate' && owner && <TranslateTab t={t} lang={lang} info={info} setInfo={setInfo} showToast={showToast} goTab={go} />}
      {tab === 'llm' && owner && <LlmTab t={t} lang={lang} info={info} setInfo={setInfo} showToast={showToast} short={!land} />}
      {tab === 'jobs' && owner && (
        <>
          {/* «Открыть в Журнале» у задачи с ошибкой — та же страница, ниже: go прокрутит к части */}
          <JobsTab t={t} lang={lang} info={info} showToast={showToast} onTotals={setJobsTotals} onOpenAudit={onOpenAudit} goTab={go} />
          <PartHead t={t} part="journal" />
          <ServerJournal t={t} lang={lang} showToast={showToast} />
          <PartHead t={t} part="about" />
          <AboutTab t={t} lang={lang} info={info} setInfo={setInfo} showToast={showToast} up={up} setUp={setUp} />
        </>
      )}
    </div>
  );

  // Оглавление на телефоне и лёжа: список строк по частям, над ним поиск. Строки — кнопки; имя кнопки — название и состояние
  // через запятую, иначе диктор слил бы их в одно слово. Название части прилипает к верху, пока листается её список (windows.css)
  const rows = (
    <nav ref={navRef} className="settings-nav" aria-label={t.settings}>
      <div className="set-find-wrap">{findBox}</div>
      {hits || cats.map((c, at) => (
        <div key={c.id} className="settings-nav-group" data-cat={c.id}>
          {!oneCat && <h3 className="settings-nav-title" id={`set-nav-${at}`}><span className="settings-nav-ico" aria-hidden="true"><c.Mark /></span>{c.name}</h3>}
          <ul className="settings-nav-rows" aria-labelledby={oneCat ? undefined : `set-nav-${at}`}>
            {c.tabs.map(([key, name]) => {
              const line = lineOf(key);
              const on = land && tab === key;
              return (
                <li key={key}>
                  <button type="button" data-key={key} aria-label={line ? `${name}, ${line[0]}` : name} aria-current={on ? 'true' : undefined}
                    className={`settings-row${on ? ' on' : ''}${phone && came?.key === key ? ' came' : ''}`} onClick={(e) => go(key, e)}>
                    <span className="settings-row-ico" aria-hidden="true">{markOf(key)}</span>
                    <span className="settings-row-text">
                      <span className="settings-row-name">
                        {name}
                        {key === 'jobs' && up?.newer && <BrandMark size={16} className="settings-row-new" />}
                      </span>
                      {line && <small className={`settings-row-state${line[1] ? ` ${line[1]}` : ''}`}>{line[0]}</small>}
                    </span>
                    {phone && <span className="settings-row-chev" aria-hidden="true"><IconChevronRight /></span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {!owner && !found && <p className="settings-nav-note">{t.set_person_note}</p>}
    </nav>
  );

  return (
    <div className={`modal-overlay active pop settings-overlay${above ? ' above' : ''}${land ? ' is-land' : ''}${closing ? ' closing' : ''}`} onClick={close}>
      <div ref={contentRef} className={`stats-content settings-content settings-main${phone ? ' is-phone' : ''}${land ? ' is-land' : ''}${screen ? ' on-screen' : ''}${listBar ? ' on-list' : ''}${desk ? ' is-desk' : ''}${phone && slide ? ` slide-${slide}` : ''}`}
        role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}
        onClickCapture={screen ? secondTap : undefined} onMouseDownCapture={screen ? secondTap : undefined}>
        {/* Экран раздела: строка липнет к верху — путь назад всегда под пальцем. Название в ней — для глаза, диктор читает заголовок ниже */}
        {screen && (
          <div ref={barRef} className={`settings-screen-bar${titled ? ' titled' : ''}`}>
            <button type="button" className="settings-back" onClick={back}><IconChevronLeft />{t.settings}</button>
            <span className="settings-bar-title" aria-hidden="true">{label}</span>
            {closeBtn}
          </div>
        )}
        {listBar && (
          <div ref={barRef} className={`settings-screen-bar list${titled ? ' titled' : ''}`}>
            <span />
            <span className="settings-bar-title" aria-hidden="true">{t.settings}</span>
            {closeBtn}
          </div>
        )}
        {/* Компьютер: заголовок, поиск и крестик — одна верхняя полоса, которая не листается */}
        {desk ? (
          <div className="set-top">
            <h2 id="settings-title" className="stats-title settings-title">{t.settings}</h2>
            {findBox}
            {closeBtn}
          </div>
        ) : (
          <>
            {!screen && !listBar && <div className="modal-actions-top">{closeBtn}</div>}
            {/* На экране раздела заголовок окна спрятан, но остаётся: им окно названо для экранного диктора */}
            <h2 id="settings-title" ref={listBar ? listHeadRef : undefined} className="stats-title settings-title">{t.settings}</h2>
          </>
        )}
        <div className="settings-body">
          {desk && (
            // Обе части раскрыты всегда: 13 разделов помещаются, а раскрытие по одной прятало «Сервер», пока не нажмёшь. Название
            // части — заголовок, не кнопка; заголовок внутри role=tablist недопустим, поэтому он над списком вкладок и называет его.
            // Вкладка тоже «открывает» раздел (go): сузили окно до телефонного — на экране он, а не список
            <nav ref={navRef} className="set-rail" aria-label={t.settings}>
              {cats.map((c) => (
                <div key={c.id} className="set-cat" data-cat={c.id}>
                  {!oneCat && (
                    <h3 className="set-cat-head" id={`set-cat-${c.id}`}>
                      <span className="set-cat-ico" aria-hidden="true"><c.Mark /></span>
                      <span className="set-cat-name">{c.name}</span>
                    </h3>
                  )}
                  <div className="set-secs" role="tablist" aria-orientation="vertical" aria-labelledby={oneCat ? undefined : `set-cat-${c.id}`} aria-label={oneCat ? c.name : undefined}>
                    {c.tabs.map(([key, name]) => {
                      const line = lineOf(key);
                      return (
                        <button key={key} id={`set-tab-${key}`} type="button" role="tab" aria-selected={tab === key}
                          className={`settings-tab${tab === key ? ' active' : ''}`} onClick={() => go(key)}>
                          <span className="settings-tab-name">
                            {name}
                            {key === 'jobs' && up?.newer && <BrandMark size={16} className="settings-tab-new" />}
                          </span>
                          {line && <small className={`settings-tab-state${line[1] ? ` ${line[1]}` : ''}`}>{line[0]}</small>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {!owner && <p className="settings-nav-note">{t.set_person_note}</p>}
            </nav>
          )}
          {(land || (phone && !open)) && rows}
          {screen && (
            <div className="settings-head">
              <span className="set-pane-ico" aria-hidden="true">{markOf(tab)}</span>
              <div>
                <h2 ref={headRef} className="settings-head-title" tabIndex={-1}>{label}</h2>
                {here && <p className={`settings-head-state${here[1] ? ` ${here[1]}` : ''}`}>{here[0]}</p>}
                {DEVICE_TABS.includes(tab) && <p className="set-device">{t.set_device_only}</p>}
              </div>
            </div>
          )}
          {/* Раздел стоит на одном месте дерева при любом виде окна: сузили окно до телефонного — открытая страница человека,
              введённое в поле и прочее остаются, а не рисуются заново */}
          {(desk || !phone || open) && (
            <div ref={desk ? paneRef : undefined} className={desk ? 'set-pane' : 'set-plain'}>
              {desk && !hits && (
                <div className="set-pane-head">
                  <span className="set-pane-ico" aria-hidden="true">{markOf(tab)}</span>
                  <div>
                    <h2 className="set-pane-title">{label}</h2>
                    {/* Обычное состояние уже стоит слева, под выбранным разделом; здесь — только то, что требует внимания */}
                    {here?.[1] && <p className={`set-pane-state ${here[1]}`}>{here[0]}</p>}
                    {DEVICE_TABS.includes(tab) && <p className="set-device">{t.set_device_only}</p>}
                  </div>
                </div>
              )}
              {desk && hits}
              {!(desk && hits) && panel}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SettingsModal;

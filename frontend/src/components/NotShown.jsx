import { useEffect, useState } from 'react';
import { changeHidden, loadHidden, plainTag, useHidden } from '../hiddenTags';
import { errorText } from '../apiError';
import { IconBan, IconClose } from './icons';

// Сколько подсказок видно сразу: два-три ряда чипов, остальное — по «Ещё N» или по набранным буквам
const SUGGEST_SHOWN = 14;
const SUGGEST_MAX = 60;

// Настройки: «Не показывать» (hiddenTags.js). Список тегов человека, поле с подсказками из тегов его библиотеки и способ —
// убрать совсем или размыть. Набранное в поле добавляется как есть: «хоррор» нет среди тегов библиотеки, но сервер знает,
// какие теги под ним понимать. Подсказки, которые список уже покрывает (scary при «horror»), не предлагаем
const NotShown = ({ t, Title, showToast }) => {
  const hid = useHidden();
  const [all, setAll] = useState([]);
  const [text, setText] = useState('');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    loadHidden();
    fetch('/api/hide-tags/suggest').then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d) setAll(d.tags || []); }, () => {});
    return () => { alive = false; };
  }, []);
  const send = async (body) => {
    setBusy(true);
    try { await changeHidden(body); return true; } catch (err) { showToast?.(errorText(t, err), 'error'); return false; } finally { setBusy(false); }
  };
  // Теги — как на сайтах, по-английски; набранное по-русски тег картинки находит по переводу (locales/tags.*.js)
  const label = (tag) => tag;
  const words = (tag) => t.tag_names?.[tag.replace(/ /g, '_')] || '';
  const q = plainTag(text);
  const free = all.filter((x) => !hid.of[x.tag] && (!q || x.tag.includes(q) || words(x.tag).toLowerCase().includes(q)));
  // Добавили — тост с «Отменить»: чип нажимают одним касанием, а при «Убирать совсем» он сразу прячет игры
  const addTag = async (tag) => {
    if (!(await send({ add: [tag] }))) return false;
    showToast?.(t.hidden_added(label(tag)), 'success', { label: t.undo, onClick: async () => { if (await send({ remove: [tag] })) showToast?.(t.hidden_returned(label(tag))); } });
    return true;
  };
  const shown = free.slice(0, more || q ? SUGGEST_MAX : SUGGEST_SHOWN);
  const add = async (e) => {
    e.preventDefault();
    if (q && await addTag(q)) setText('');
  };
  return (
    <section className="set-section" data-section="not-shown">
      <Title t={t} title={t.hidden_title} hint={t.hidden_hint} />
      {hid.tags.length > 0 && (
        <div className="filter-chips fav-chips hid-list">
          {hid.tags.map((tag) => (
            <button key={tag} type="button" className="chip active" disabled={busy} aria-label={t.hidden_remove(label(tag))} data-tip={t.hidden_remove(label(tag))}
              onClick={() => send({ remove: [tag] })}><IconBan /> {label(tag)} <IconClose /></button>
          ))}
        </div>
      )}
      <form className="hid-add" onSubmit={add}>
        <input type="text" className="set-terms-input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t.hidden_add_ph} aria-label={t.hidden_add_ph}
          maxLength={100} autoComplete="off" spellCheck={false} autoCapitalize="none" />
        <button type="submit" className="meta-status-btn" disabled={!q || busy}>{t.hidden_add}</button>
      </form>
      {shown.length > 0 && (
        <div className="hid-suggest">
          <span className="hid-suggest-label">{t.hidden_suggest}</span>
          {shown.map((x) => (
            <button key={x.tag} type="button" className="chip" disabled={busy} onClick={() => addTag(x.tag)}>
              {x.tag}<span className="chip-count">{x.n}</span>
            </button>
          ))}
          {!more && !q && free.length > shown.length && (
            <button type="button" className="tag-reset" onClick={() => setMore(true)}>{t.hidden_suggest_more(Math.min(free.length, SUGGEST_MAX) - shown.length)}</button>
          )}
        </div>
      )}
      <div className="hid-mode">
        <span className="hid-mode-label" id="hid-mode-label">{t.hidden_mode}</span>
        <div className="set-choice" role="radiogroup" aria-labelledby="hid-mode-label">
          {['hide', 'blur'].map((mode) => (
            <button key={mode} type="button" role="radio" aria-checked={hid.mode === mode} disabled={busy}
              className={`set-choice-btn${hid.mode === mode ? ' active' : ''}`} onClick={() => { if (hid.mode !== mode) send({ mode }); }}>{t[`hidden_mode_${mode}`]}</button>
          ))}
        </div>
        <p className="set-hint">{t[`hidden_mode_${hid.mode}_hint`]}</p>
      </div>
    </section>
  );
};

export default NotShown;

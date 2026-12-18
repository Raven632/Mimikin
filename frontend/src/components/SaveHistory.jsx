import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../confirm';
import { errorText, httpError } from '../apiError';
import StateView from './StateView';
import MetaLine from './MetaLine';
import { IconArrowLeft, IconHourglass } from './icons';
import { saveFacts, slotName } from '../saveSlots';

// lang — имя героя в подписи слота, как в «Кто есть кто», когда у игры нет своего перевода
async function fetchHistory(id, lang) {
  const res = await fetch(`/api/saves/history/${encodeURIComponent(id)}?lang=${encodeURIComponent(lang || '')}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);
  // Настройки и общие данные — после слотов
  return [...(data.slots || []), ...(data.extras || []).map((x) => ({ ...x, extra: true }))];
}

// «История сейвов» в окне игры: слоты и их прежние версии (сервер хранит их при каждой
// перезаписи слота, при удалении в игре и при импорте) — любую можно вернуть
export default function SaveHistory({ game, t, lang, notify, onClose, onRestored }) {
  const [slots, setSlots] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  // Прочитать заново — после возврата версии
  const [reload, setReload] = useState(0);

  const when = useCallback((at) => new Date(at).toLocaleString(lang, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  }), [lang]);

  useEffect(() => {
    let alive = true;
    fetchHistory(game.id, lang).then(
      (list) => { if (alive) { setSlots(list); setError(''); } },
      (e) => { if (alive) setError(errorText(t, e)); },
    );
    return () => { alive = false; };
  }, [game.id, t, lang, reload]);

  const noOlder = !!slots?.length && slots.every((slot) => slot.versions.length === 0);

  const restore = async (slot, version) => {
    const ok = await confirmDialog({
      title: t.saves_restore_title,
      name: game.displayTitle || game.title,
      text: t.saves_restore_text(slotName(slot.key, t), when(version.at)),
      confirmLabel: t.saves_restore,
    });
    if (!ok) return;
    setBusy(version.id);
    try {
      const res = await fetch(`/api/saves/history/${encodeURIComponent(game.id)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: slot.key, version: version.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw httpError(res, data);
      notify(t.saves_restored, 'success');
      onRestored?.();
      setReload((n) => n + 1);
    } catch (e) {
      notify(errorText(t, e), 'error');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="save-history">
      {/* Назад — слева над заголовком, как «Назад» в «Найти»: справа он стоял вплотную к крестику окна, два выхода рядом */}
      <button type="button" className="catalog-back save-history-back" onClick={onClose}><IconArrowLeft /> {t.modal_tab.shots}</button>
      <h2 className="save-history-title">{t.saves_history}</h2>
      <p className="save-history-hint">{t.saves_history_hint}</p>
      {/* Прежних версий нет ни у одного слота — одна строка вместо одинаковой под каждым */}
      {noOlder && <p className="save-history-hint">{t.saves_no_versions_any}</p>}

      {error && <StateView kind="error" title={error} onRetry={() => { setError(''); setReload((n) => n + 1); }} retryLabel={t.retry} />}
      {!error && !slots && <StateView kind="loading" title={t.saves_loading} />}
      {!error && slots && slots.length === 0 && <StateView title={t.saves_none} hint={t.saves_none_hint} />}

      {slots?.map((slot) => (
        <section key={slot.key} className="save-slot">
          <h3>{slotName(slot.key, t)}</h3>
          {slot.extra && /global$/i.test(slot.key) && <p className="save-version-none">{t.saves_global_hint}</p>}
          <div className="save-version current">
            <div className="save-version-main">
              <span className="save-version-when">
                {slot.current ? `${t.saves_now}, ${when(slot.current.at)}` : t.saves_empty_slot}
              </span>
              <MetaLine className="save-version-info" parts={saveFacts(slot.current?.summary, t, lang)} />
            </div>
          </div>
          {slot.versions.length === 0 && !noOlder && <p className="save-version-none">{t.saves_no_versions}</p>}
          {slot.versions.map((v) => (
            <div key={v.id} className="save-version">
              <div className="save-version-main">
                <span className="save-version-when">{when(v.at)}</span>
                <MetaLine className="save-version-info" parts={saveFacts(v.summary, t, lang)} />
                {t.saves_reason[v.reason] && <span className="save-version-reason">{t.saves_reason[v.reason]}</span>}
              </div>
              <button type="button" className="save-version-btn" disabled={!!busy} onClick={() => restore(slot, v)}>
                {busy === v.id ? <IconHourglass /> : t.saves_restore}
              </button>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

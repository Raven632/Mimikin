import { useEffect, useState } from 'react';
import { formatPlaytime } from '../formatUnits';
import { errorText } from '../apiError';
import { Notice } from './GameNotice';
import { IconSaveDown } from './icons';

// Сейвы, которые игра сама не увидит: свои файлы в папке игры (из архива, сделанного на компьютере) и сейвы от прошлой
// копии этой игры (удалили и добавили заново). Один вопрос в окне игры, без модального окна: «Взять» копирует их в
// сейвы того, кто нажал (занятый слот уходит в историю сейвов), «Не нужно» убирает вопрос. Сервер отвечает пустотой,
// если спрашивать не о чем (api/src/utils/foundSaves.js). onTaken — перечитать сейвы игры
const FoundSaves = ({ game, t, lang, notify, onTaken }) => {
  const [offer, setOffer] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/saves/found/${encodeURIComponent(game.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setOffer(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, [game.id]);

  if (!offer || (!offer.folder && !offer.previous?.length)) return null;
  const date = (at) => new Date(at).toLocaleDateString(lang, { day: 'numeric', month: 'long' });
  // Что спрашиваем: сначала папка игры, после ответа — следующий вопрос
  const ask = offer.folder
    ? { from: 'folder', text: t.found_folder(offer.folder.slots, date(offer.folder.at)), take: t.found_take }
    : (() => {
      const p = offer.previous[0];
      return { from: 'previous', dir: p.dir, text: t.found_previous(p.slots, formatPlaytime(p.minutes * 60, t), date(p.at)), take: t.found_connect };
    })();

  const answer = async (action) => {
    setBusy(true);
    const res = await fetch(`/api/saves/found/${encodeURIComponent(game.id)}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: ask.from, dir: ask.dir }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const body = await res?.json().catch(() => ({}));
      notify?.(errorText(t, res ? { status: res.status, error: body?.error, reason: body?.reason } : {}, { fallback: t.found_failed }), 'error');
      return;
    }
    if (action === 'take') {
      const body = await res.json().catch(() => ({}));
      notify?.(t.found_done(body.slots || 0), 'info');
      onTaken?.();
    }
    setOffer((o) => (ask.from === 'folder' ? { ...o, folder: null } : { ...o, previous: o.previous.slice(1) }));
  };

  // Строка сообщения (GameNotice): слотов столько, сколько нашлось в первом вопросе; главное — «Взять», весь вопрос — в «Подробнее».
  // Золотая «Взять» из раскрытого блока ушла: золото в окне одно — «Играть»
  // Время в строке — по нему видно, настоящие это сейвы или заглушки; сервер присылает seconds у самого долгого слота, нет — число слотов
  const slots = ask.from === 'folder' ? offer.folder.slots : offer.previous[0].slots;
  const seconds = ask.from === 'folder' ? offer.folder.seconds : offer.previous[0].seconds;
  return (
    <Notice kind="found" t={t} icon={<IconSaveDown />} text={t.game_notice.found(slots, formatPlaytime(seconds, t))}
      action={<button type="button" className="btn2" disabled={busy} onClick={() => answer('take')}>{ask.take}</button>}>
      <div className="found-saves" role="group" aria-label={t.found_label}>
        <span className="found-text">{ask.text}</span>
        <div className="found-actions">
          <button type="button" className="btn2" disabled={busy} onClick={() => answer('take')}>{ask.take}</button>
          <button type="button" className="btn3" disabled={busy} onClick={() => answer('skip')}>{t.found_skip}</button>
        </div>
      </div>
    </Notice>
  );
};

export default FoundSaves;

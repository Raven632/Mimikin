import { useEffect, useState } from 'react';
import { getMediaUrl } from '../coverUrl';
import { useNoSpoilers, useGameLock } from '../foundScenes';
import StateView from './StateView';
import { useHidden, veilOf } from '../hiddenTags';
import { galleryUrl } from '../apiUrl';

// Картинки в карточке игры: кадры магазина («Из магазина N», все сохранённые) и шесть CG из самой игры («Из игры»,
// сервер: services/gameCg.js). Переключатель есть, только когда есть оба; галереи у игры нет — как раньше, одни кадры
// магазина (открывается «Из игры», если есть что показать; «Без спойлеров» ничего не оставил — ряд магазина). CG берутся с учётом «Без спойлеров» (только найденные сцены) и скрытых тегов; «Скрыть» (H) размывает их так же,
// как кадры магазина: те же .game-screens. Кадр из игры открывает галерею сразу на нём (его альбом и место в альбоме) —
// крупно его смотрят там, а не здесь; «Вся галерея» — галерею с начала
// Рамка — по самим кадрам: у «Из игры» 17:13 (кадр RPG Maker), а если большая часть шире 16:10 — 16:9, без чёрных
// полос; кадр по-прежнему целиком. Шесть кадров — по три в ряд: по четыре второй ряд вышел бы наполовину пустым
const WIDE_FRAME = 1.6;
const gridClass = (n, { cg, wide } = {}) => `game-screens${cg ? ' cg' : ''}${wide ? ' wide' : ''}${n === 6 ? ' six' : ''}`;

const GameCardPics = ({ game, t, shots, landed, hold, onShot, onBad, onGallery }) => {
  const [noSpoil] = useNoSpoilers();
  // Игра не начата, но «Скрывать ненайденные» включили для неё руками — сервер закрывает и её (force), и при выключенном общем выборе:
  // правило вкладки «Кто есть кто» и галереи (peopleView.lockOf)
  const [byHand, , open] = useGameLock(game.id);
  const lockAll = noSpoil && !open;
  // Список «Не показывать»: поменяли — кадры спрашиваем заново; при «размывать» сервер помечает кадр (veil), и он закрыт до «Показать»
  const hid = useHidden();
  const [got, setGot] = useState({ key: '', data: null });
  const key = `${game.id}|${lockAll ? 1 : 0}${byHand ? 'f' : ''}|${hid.mode}|${hid.tags.join(',')}`;
  useEffect(() => {
    // Ответ спрашиваем сразу, а не после посадки окна: он ждёт у ворот (hold) и ложится вместе с остальным, а не отдельным сдвигом
    if (game.shelf) return undefined;
    const ctl = new AbortController();
    fetch(`/api/gallery/${encodeURIComponent(game.id)}/picks${lockAll || byHand ? `?nospoil=1${byHand ? '&force=1' : ''}` : ''}`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => hold(() => setGot({ key, data })), () => {});
    return () => ctl.abort();
  }, [game.id, game.shelf, lockAll, byHand, key, hold]);

  const data = got.key === key ? got.data : null;
  const frames = data?.frames || [];
  const hasGame = !!data && (frames.length > 0 || data.held);
  const hasStore = shots.length > 0;
  const [asked, setAsked] = useState('');
  const mode = hasGame && hasStore ? (asked || (frames.length > 0 ? 'game' : 'store')) : hasGame ? 'game' : 'store';
  if (!hasStore && !hasGame) return null;
  const name = game.displayTitle || game.title;
  const sized = frames.filter((f) => f.w > 0 && f.h > 0);
  const wideGame = sized.length > 0 && sized.filter((f) => f.w / f.h >= WIDE_FRAME).length * 2 > sized.length;

  return (
    <>
      {hasGame && hasStore ? (
        <div className="shots-seg card-pics-switch" role="group" aria-label={t.card_pics_group}>
          <button type="button" className={mode === 'store' ? 'on' : undefined} aria-pressed={mode === 'store'} onClick={() => setAsked('store')}>{t.card_pics_store(shots.length)}</button>
          <button type="button" className={mode === 'game' ? 'on' : undefined} aria-pressed={mode === 'game'} onClick={() => setAsked('game')}>{t.card_pics_game}</button>
        </div>
      ) : (
        <div className="modal-section-label card-pics-label">{t.fact_screens}</div>
      )}
      {mode === 'store' && (
        <div className={gridClass(shots.length)}>
          {shots.map(({ src, i }) => (
            // До посадки окна — пустая плитка того же размера: сетка не двигается, когда приходят картинки
            <button key={src} type="button" className={`screen-thumb${landed ? '' : ' pending'}`} onClick={() => onShot(i)} aria-label={landed ? undefined : `${name} — ${i + 1}`}>
              {landed && <img src={getMediaUrl(src, 360)} alt={`${name} — ${i + 1}`} loading="lazy" decoding="async" onError={() => onBad(src)} />}
            </button>
          ))}
        </div>
      )}
      {mode === 'game' && frames.length > 0 && (
        <>
          <div className={gridClass(frames.length, { cg: true, wide: wideGame })} data-testid="card-cg">
            {frames.map((f, i) => (
              <button key={f.file} type="button" className="screen-thumb" onClick={() => onGallery(f)} {...veilOf(hid, f.veil, `pic:${game.id}:${f.file}`, t)}>
                <img src={galleryUrl(game.id, 'thumb', f.file)} alt={`${name} — ${i + 1}`} loading="lazy" decoding="async" />
              </button>
            ))}
          </div>
          <div className="card-pics-more-row">
            <button type="button" className="gallery-play card-pics-more" onClick={() => onGallery(null)}>{t.card_pics_all(data.total)}</button>
          </div>
        </>
      )}
      {mode === 'game' && !frames.length && (
        <StateView kind="empty" title={t.card_pics_held}>
          <div className="card-pics-more-row">
            <button type="button" className="gallery-play card-pics-more" onClick={() => onGallery(null)}>{t.card_pics_all(data.total)}</button>
          </div>
        </StateView>
      )}
    </>
  );
};

export default GameCardPics;

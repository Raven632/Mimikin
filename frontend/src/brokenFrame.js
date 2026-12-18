import { useState } from 'react';
import { isOwner } from './me';

// «Кадр собран неправильно» (только владелец) — строка меню «Ещё» просмотра (ViewerMore): одно нажатие убирает кадр из Ленты и показа у
// всех (services/brokenFrames.js), кадр уходит в список Ревизии. Просмотр после этого идёт дальше сам — onDone.
// → { can — строка нужна (владелец), busy — запрос в пути, mark(game, file, onDone) }
export const useBrokenMark = () => {
  const [busy, setBusy] = useState(false);
  const mark = async (game, file, onDone) => {
    if (busy || !game || !file) return;
    setBusy(true);
    const r = await fetch('/api/pictures/broken', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ game, file, broken: true }) }).catch(() => null);
    setBusy(false);
    if (r?.ok) onDone?.();
  };
  return { can: isOwner(), busy, mark };
};

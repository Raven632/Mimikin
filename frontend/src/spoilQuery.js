// «Без спойлеров» в окне «Сцены» всей библиотеки и в поиске по репликам: сервер (services/sceneSpoil.js) сам знает, что человек
// нашёл («Путь»), но общий выбор и замки отдельных игр лежат в браузере — их мы и дописываем к запросу. Правило закрытия то же, что
// у галереи игры (foundScenes.js, peopleView.lockOf)
const HAND = 'rpg_scenes_nospoil_game:';   // как gameKey в foundScenes.js; unit-тест держит их вместе

// Игры с выбором по игре в этом браузере: '1' — закрыты руками (замок игры в галерее и в «Кто есть кто»), '0' — открыты только они
export function handLocked(value = '1') {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(HAND) && localStorage.getItem(k) === value) out.push(k.slice(HAND.length));
    }
  } catch { /* без хранилища — только общий выбор */ }
  return out;
}

// noSpoil — общий выбор (useNoSpoilers). → '&nospoil=1&lock=игра,игра&open=игра' или ''. Открытые по одной нужны только при общем выборе
export function spoilQuery(noSpoil) {
  const hand = handLocked();
  const open = noSpoil ? handLocked('0') : [];
  return `${noSpoil ? '&nospoil=1' : ''}${hand.length ? `&lock=${encodeURIComponent(hand.join(','))}` : ''}${open.length ? `&open=${encodeURIComponent(open.join(','))}` : ''}`;
}

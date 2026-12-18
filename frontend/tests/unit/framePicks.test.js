import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { FRAME_PICKS } from '../../src/framePicks.js';

// «Как кино», «Дальше похожие» и «По вкусу» без строгого отбора кадров всегда пусты, поэтому в этой версии входов в них нет
// (framePicks.js). Компоненты тянут модули без расширения и в node не грузятся — как в jdLine.test.js, смотрим на текст: каждый
// вход стоит за FRAME_PICKS. Включат отбор — переключатель станет true, и этот тест надо будет переписать на «входы есть»
const src = (f) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');

test('кадры строгого отбора: в этой версии выключены', () => {
  assert.equal(FRAME_PICKS, false);
});

test('«Как кино» и «Дальше похожие»: галерея игры не спрашивает /film, «Избранное» — без film=1', () => {
  // Без /film нет рамок: filmable и canDrift ложны, строк «Как кино» и «Дальше похожие» в «Ещё» нет
  assert.match(src('components/GameGallery.jsx'), /useEffect\(\(\) => \{\n\s+if \(!FRAME_PICKS\) return undefined;\n\s+let alive = true;\n\s+fetch\(`\/api\/gallery\/\$\{encodeURIComponent\(game\.id\)\}\/film`\)/);
  // Без film у кадров (сервер даёт его только по film=1) filmItem ложен — ни кино, ни цепочки
  const fav = src('components/FavoritesGallery.jsx');
  assert.match(fav, /fetch\(FRAME_PICKS \? '\/api\/favorites\?film=1' : '\/api\/favorites'\)/);
  assert.equal(fav.match(/\/api\/favorites\?film=1/g).length, 1);
});

test('«По вкусу»: переключателя в Ленте нет, запомненный на устройстве режим не включается', () => {
  const feed = src('components/PictureFeed.jsx');
  assert.match(feed, /\{FRAME_PICKS && !off && \(\n\s+<label className="catalog-check feed-switch">/);
  assert.match(feed, /useState\(\(\) => FRAME_PICKS && readTaste\(\)\)/);
  assert.match(feed, /taste: FRAME_PICKS && readTaste\(\)/);
  assert.ok(!/useState\(readTaste\)/.test(feed));
});

test('«Вкус ленты»: части в Настройках нет, сводку журнала окно не спрашивает', () => {
  const modal = src('components/SettingsModal.jsx');
  assert.match(modal, /\{FRAME_PICKS && \(\n\s+<>\n\s+<PartHead t=\{t\} part="taste" \/>\n\s+<TasteSettings /);
  assert.match(modal, /if \(!FRAME_PICKS\) return undefined;\n\s+let alive = true;\n\s+fetch\('\/api\/taste'\)/);
});

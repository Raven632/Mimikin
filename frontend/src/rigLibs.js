// Свои проигрыватели Spine и Live2D (Настройки → «Разбор» → «Spine и Live2D», components/RigLibs.jsx; сервер — api/src/services/rigLibs.js).
// Чистые функции подписей — их проверяют быстрые тесты — и переход к части из галереи («Загрузить свой» у строки «нет проигрывателя»)

// Открыть Настройки на части «Spine и Live2D» поверх окна, где спросили (App.jsx слушает событие)
export const SETTINGS_EVENT = 'rpg-settings';
export const openRigLibs = () => window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: 'rigs' }));

// Что за файл, одной подписью: «PixiJS 5.3.12», «pixi-spine 2.1.14», «Ядро Live2D», «Live2D для PIXI 0.3.0». L — t.rig_libs
export function libKind(L, lib) {
  const v = lib?.version ? ` ${lib.version}` : '';
  if (lib?.kind === 'pixi') return `PixiJS${v}`;
  if (lib?.kind === 'spine') return `pixi-spine${v}`;
  if (lib?.kind === 'core') return L.kind_core;
  if (lib?.kind === 'l2d') return `${L.kind_l2d}${v}`;
  return '';
}

// Что он умеет — отдельной строкой: для какого PIXI, какие версии Spine читает, модели какой версии Cubism открывает
export function libFits(L, lib) {
  if (lib?.kind === 'spine') return [lib.pixi ? L.for_pixi(lib.pixi) : '', lib.reads?.length ? L.reads(lib.reads.join(', ')) : ''].filter(Boolean).join('. ');
  if (lib?.kind === 'core') return lib.version ? L.models(lib.version) : '';
  if (lib?.kind === 'l2d') return lib.pixi ? L.for_pixi(lib.pixi) : '';
  return '';
}

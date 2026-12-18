// Движок игры по полю engine из /api/games: '' — RPG Maker MV/MZ (все прежние игры), 'xp' | 'vx' | 'vxace' — RGSS.
// У игр RGSS нет того, что держится на движке MV/MZ (кадры, моменты, перевод, игра вместе) — окно и запуск их прячут.
// Значения — те же, что на сервере (api/src/utils/rgssGame.js, RGSS_ENGINES и ENGINE_NAMES): держать вместе
export const RGSS = ['xp', 'vx', 'vxace'];
export const isRgss = (game) => !!game && RGSS.includes(game.engine);
const NAMES = { xp: 'RPG Maker XP', vx: 'RPG Maker VX', vxace: 'RPG Maker VX Ace' };
// Только свои ключи: «constructor» и прочее из прототипа объекта названием движка не станут
export const engineName = (engine) => (RGSS.includes(engine) ? NAMES[engine] : '');

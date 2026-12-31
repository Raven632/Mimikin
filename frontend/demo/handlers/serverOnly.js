// Разделы 8.0, которым нужен свой сервер: нейросеть со своим ключом, люди одного сервера (советы, «Вместе», «Кто есть кто»),
// резервные копии, помощники разбора, фоновые задачи, замок по PIN. Демо показывает их интерфейс, а действие отвечает заметкой
// «в демо этого нет» (texts.js). Чтение здесь тоже заметка: окно получает отказ и показывает пустое место, как сервер без
// этого раздела. Записанные ответы новых разделов, которые видны сразу (о чём игра, музыка окна, кадры игры, «Путь»), —
// в своих файлах рядом и в tests/demo/manifest.js.
//
// Где раздел целиком на сервере, строка одна на весь адрес («*»): новые адреса внутри него не требуют новой строки
const AREAS = [
  ['/api/ask/*', ['GET', 'POST'], 'server'],
  ['/api/people/*', ['GET', 'POST', 'PUT', 'DELETE'], 'server'],
  ['/api/friendmail/*', ['GET', 'POST', 'DELETE'], 'server'],
  ['/api/handoff/*', ['GET', 'POST'], 'server'],
  ['/api/deploy/*', ['GET', 'POST'], 'update'],
  ['/api/lock/*', ['POST', 'DELETE'], 'server'],
  ['/api/backup/*', ['GET', 'POST', 'DELETE'], 'server'],
  ['/api/saves/found/*', ['GET', 'POST'], 'server'],
  ['/api/settings/jobs/*', ['GET', 'POST'], 'server'],
  ['/api/settings/helpers/*', ['GET', 'POST', 'DELETE'], 'server'],
  ['/api/settings/llm/*', ['GET', 'POST'], 'server'],
  ['/api/settings/watchdog/*', ['POST'], 'server'],
  ['/api/settings/together/*', ['GET'], 'server'],
  ['/api/settings/blocked/*', ['GET'], 'server'],
];

const ROUTES = [
  // Настройки: списки, которые в демо пусты
  ['GET', '/api/settings/jobs', 'server'],
  ['GET', '/api/settings/helpers', 'server'],
  ['POST', '/api/settings/helpers', 'server'],
  ['GET', '/api/settings/journal', 'server'],
  ['POST', '/api/settings/blocked', 'server'],
  ['GET', '/api/users/addresses', 'server'],
  ['GET', '/api/account/others', 'server'],
  ['PUT', '/api/account/others', 'server'],
  ['PUT', '/api/account/others/games/:id', 'server'],
  ['PUT', '/api/account/blocks/:id', 'server'],
  ['DELETE', '/api/account/blocks/:id', 'server'],
  // «Не показывать» и «По вкусу»
  ['GET', '/api/hide-tags', 'server'],
  ['POST', '/api/hide-tags', 'server'],
  ['GET', '/api/hide-tags/suggest', 'server'],
  ['GET', '/api/taste', 'server'],
  ['PUT', '/api/taste', 'server'],
  ['DELETE', '/api/taste', 'server'],
  ['POST', '/api/taste/mark', 'server'],
  // Поиск по библиотеке своими словами и пересказ — нейросеть
  ['GET', '/api/library-search', 'server'],
  ['POST', '/api/library-search', 'server'],
  ['POST', '/api/games/:id/about', 'translate'],
  ['PUT', '/api/games/translation/terms', 'translate'],
  ['GET', '/api/recap/:id', 'server'],
  // Галерея: то, что сервер считает сам (названия сцен, открытие, ряд кадров, кадры для «Как кино»)
  ['GET', '/api/gallery/:id/titles', 'server'],
  ['POST', '/api/gallery/:id/titles', 'server'],
  ['GET', '/api/gallery/:id/titles/estimate', 'server'],
  ['GET', '/api/gallery/:id/unlock', 'server'],
  ['GET', '/api/gallery/:id/film', 'server'],
  // «Внешность»: у демо-игр выбора вида нет, и кнопки тоже; строка — на случай, если его всё же пошлют
  ['PUT', '/api/gallery/:id/look', 'server'],
  // Галерея «на этом устройстве» в демо выключена (galleryView.js readGalleryWork): строки — на случай, если её всё же спросят
  ['GET', '/api/gallery/:id/work', 'server'],
  ['GET', '/api/gallery/:id/raw', 'server'],
  ['POST', '/api/gallery/:id/frames', 'server'],
  // Spine и Live2D играет проигрыватель самой игры в рамке на сервере игр, а его в демо нет; свои проигрыватели владельца — тоже на сервере
  ['GET', '/api/gallery/:id/rig-frame', 'server'],
  ['GET', '/api/rig-libs', 'server'],
  ['POST', '/api/rig-libs', 'server'],
  ['DELETE', '/api/rig-libs/:sha', 'server'],
  ['GET', '/api/pictures/broken', 'server'],
  ['POST', '/api/pictures/broken', 'server'],
  ['POST', '/api/pictures/drift', 'server'],
  ['GET', '/api/pictures/queue', 'server'],
  ['GET', '/api/pictures/tags', 'server'],
  // Окно игры: файлы на диске, сбои запуска, друзья, моменты в корзину
  ['GET', '/api/game-files/:id/:what', 'files'],
  ['GET', '/api/game-trouble/:id', 'server'],
  ['POST', '/api/play/:id/trouble', 'server'],
  ['GET', '/api/journal/:id/friends', 'server'],
  ['GET', '/api/journal/:id/choices/friends', 'server'],
  ['POST', '/api/marks/:id/remove', 'server'],
  ['POST', '/api/marks/:id/restore', 'server'],
  ['GET', '/api/map-notes/mine', 'server'],
  ['DELETE', '/api/map-notes/mine', 'server'],
];

export default function register(r) {
  for (const [template, methods, what] of AREAS) for (const method of methods) r.off(method, template, what);
  for (const [method, template, what] of ROUTES) r.off(method, template, what);
}

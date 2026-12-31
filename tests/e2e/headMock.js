// Шапка «Сцен» галереи игры со всем, что в ней бывает: имена, «Диалоги», «Без спойлеров» со счётом, «Теги», «Внешность», «Назвать сцены»,
// «Её страница», звуки. Тридцать сцен и картинки — lookMock.js, остальное подставляем поверх (позже поставленный ответ главнее)
import { expect } from './fixtures.js';
import { mockLooks, CLOAKS, ID } from './lookMock.js';

const NAMES = ['Марта', 'Йонас', 'Грета', 'Капитан Кейн', 'Боцман Хольт', 'Лиза', 'Тео', 'Мельник Отто', 'Анна', 'Кузнец Бруно', 'Хельга', 'Матрос Ник', 'Сторож Юрген',
  'Рыбак Петер', 'Доктор Вагнер', 'Торговка Ида', 'Гонец Феликс', 'Карл', 'Юнга Макс', 'Эльза'];
const SCENES = 30;
const key = (i) => `events/${10001 + i}/Сцена ${i + 1}\n0`;

// names — сколько имён в ряду; talks — сколько диалогов; seen — сколько сцен встречено в игре (null — игру не начинали); todo — сколько сцен
// без названия (есть — на кнопке цена); scenes — сколько сцен всего; person — первое имя есть в «Кто есть кто»; looks — кнопка «Внешность»
export async function mockHead(page, { names = 4, talks = 4, seen = 7, todo = 0, person = false, looks = true, scenes = SCENES } = {}) {
  const more = Array.from({ length: talks }, (_, i) => ({ key: `dialogue/0000${i}/Talk`, kind: 'dialogue', files: [], cover: 's0.png', script: true, sum: { l: 5, p: 0, f: 'Привет', w: [NAMES[0]] } }));
  const server = await mockLooks(page, { sets: looks ? [CLOAKS] : [], more, count: scenes });
  const at = (rest) => new RegExp(`/api/gallery/${ID}/${rest}`);
  const who = NAMES.slice(0, names);
  const count = (k) => Array.from({ length: SCENES }, (_, i) => i).filter((i) => i % names === k).length;
  await page.route(at('cast(\\?.*)?$'), (route) => route.fulfill({ json: names ? {
    scenes: { names: who.map((x, k) => [x, count(k)]), rows: Object.fromEntries(Array.from({ length: SCENES }, (_, i) => [key(i), [i % names]])) } } : {} }));
  await page.route(at('titles/estimate'), (route) => route.fulfill({ json: { todo, usd: [0.004, 0.008], sec: 20, engine: 'llm' } }));
  await page.route(at('titles(\\?.*)?$'), (route) => route.fulfill({ json: { state: 'idle', done: 0, total: 0, rows: {} } }));
  await page.route(at('sounds$'), (route) => route.fulfill({ json: { count: 2, albums: [{ key: 'audio/bgm', section: 'music', files: ['audio/bgm/Sea.ogg', 'audio/bgm/Storm.ogg'] }] } }));
  // Одна запись «сцена» — уже начатая игра
  await page.route(new RegExp(`/api/journal/${ID}(\\?seen=1)?$`), (route) => route.fulfill({ json: Array.from({ length: seen || 0 }, (_, i) => ({ id: `a${i}`, at: i + 1, kind: 'scene', label: 'x', key: `${i + 1}:5:40` })) }));
  if (person) await page.route(new RegExp(`/api/people/${ID}(\\?.*)?$`), (route) => route.fulfill({ json: {
    people: [{ id: 'a1', name: who[0], src: who[0], gender: 'f', met: true, scenes: count(0), cast: [who[0]], role: '', manner: '', face: null, party: false, profile: '', start: [], full: [], refs: [], edited: [], found: 1 }],
    places: [], links: [], state: 'idle', done: 0, total: 0, engine: null, made: null, stale: false } }));
  return server;
}

// «Сцены» галереи на любом языке: кнопки — по месту, а не по подписи
export async function openHead(page) {
  await page.goto('/');
  await page.locator('.nav-tab').nth(1).click();
  await page.locator('.library > .game-card', { hasText: 'Starfall Inn' }).locator('.card-title').click();
  await page.locator('.act-gallery').click();
  await page.locator('.gallery-source').nth(1).click({ timeout: 20_000 });
  await expect(page.locator('.scene-tile').first()).toBeVisible();
}

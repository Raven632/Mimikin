// Ответы сервера для «Настройки → Копии»: список копий, восстановление из лежащей копии с `items`. Нужны
// тестам стойки — игр с нужным числом «без файлов» в демо-библиотеке нет, а сервер копий строится отдельно
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// Игра номер 1 (и каждая третья после неё) без файлов; у первой — ссылки на два сайта, у четвёртой — ни одной
export function makeItems(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `mock-game-${i}`,
    title: `Mock Game ${i}`,
    cover: `_mockcov/${i % 7}.png`,
    there: i % 3 !== 1,
    link: i === 1
      ? 'https://store.steampowered.com/app/5555/,https://maker1.itch.io/mock-game-1'
      : i === 4 ? '' : 'https://vndb.org/v123',
    playtime: i === 1 ? 7260 : 0,
    status: '',
    saves: 1,
  }));
}

export const COPIES = [
  { name: 'mimikin-backup_2026-11-16_03-00.7z', at: Date.parse('2026-11-16T03:00:00Z'), size: 21_400_000, here: true, second: false, locked: true, verified: true },
  { name: 'mimikin-backup_2026-11-15_03-00.zip', at: Date.parse('2026-11-15T03:00:00Z'), size: 20_900_000, here: true, second: true, locked: false, verified: false },
];

// state — что отвечает GET /api/backup/copies (поверх обычного), restore — ответ или функция(запрос, номер вызова).
// Формы ответов — как у настоящего сервера (api/src/routes/backup.js, services/backups.js): last.second — null или { ok, why };
// POST /copies и /check отвечают тем же снимком плюс made / checked; восстановление — ещё people и covers
export async function mockBackup(page, { items = makeItems(30), state = {}, restore, restoreFile } = {}) {
  const calls = { restore: [], make: 0, check: 0, place: [], file: [] };
  const data = {
    auto: true, password: true, copies: COPIES,
    place: { path: '/backups', hostPath: '', on: false, state: 'not-mounted', free: 0, sameDisk: false },
    last: { at: Date.parse('2026-11-16T03:00:00Z'), ok: true, why: '', name: COPIES[0].name, second: null },
    check: { at: Date.parse('2026-11-16T03:05:00Z'), name: COPIES[0].name, ok: true, why: '', games: items.length, live: items.length, people: 1, saves: items.length },
    ...state,
  };
  await page.route('**/_mockcov/**', (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
  await page.route(/\/api\/backup\/copies$/, (route) => {
    if (route.request().method() === 'POST') { calls.make++; return route.fulfill({ json: { ...data, made: { name: COPIES[0].name, size: COPIES[0].size, games: items.length, saves: items.length, second: false } } }); }
    return route.fulfill({ json: data });
  });
  await page.route(/\/api\/backup\/check$/, (route) => { calls.check++; return route.fulfill({ json: { ...data, checked: data.check } }); });
  await page.route(/\/api\/backup\/place$/, (route) => { calls.place.push(route.request().postDataJSON()); return route.fulfill({ json: data }); });
  await page.route(/\/api\/backup\/copies\/[^/]+\/restore$/, (route) => {
    const body = route.request().postDataJSON() || {};
    calls.restore.push({ url: route.request().url(), body });
    const answer = typeof restore === 'function' ? restore(body, calls.restore.length) : restore;
    if (answer?.status) return route.fulfill({ status: answer.status, json: answer.json });
    const there = items.filter((x) => x.there).length;
    return route.fulfill({ json: answer || { games: there, shelved: items.filter((x) => !x.there).map((x) => x.id), saves: items.length, peopleSaves: 0, keptKey: 'k', covers: 0, people: 0, items } });
  });
  // Загрузка файла копии (старый путь): пароль — отдельное поле формы; restoreFile(пароль, номер вызова) — ответ или undefined
  await page.route(/\/api\/backup\/restore$/, (route) => {
    const form = route.request().postData() || '';
    const password = form.match(/name="password"\r\n\r\n([^\r]*)/)?.[1] || '';
    calls.file.push({ password });
    const answer = restoreFile?.(password, calls.file.length);
    if (answer?.status) return route.fulfill({ status: answer.status, json: answer.json });
    const there = items.filter((x) => x.there).length;
    return route.fulfill({ json: answer || { success: true, games: there, shelved: items.filter((x) => !x.there).map((x) => x.id), saves: items.length, peopleSaves: 0, keptKey: 'k', covers: 0, people: 0, items } });
  });
  return { calls, items, data };
}

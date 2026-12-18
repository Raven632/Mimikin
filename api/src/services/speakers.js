// Словарь подписей игры (utils/speaker.js) для галереи: его строит проход людей (people.walk → w.dict), второго прохода по картам нет.
// Плеер сцен прохода не ждёт: dictOf отдаёт, что уже есть (нет — только однозначные формы подписи), и будит проход фоном. «Кто в сцене»
// (gallery.cast) и сохраняемые разборы (названия сцен, индекс «Спросить игру», строки сцен) ждут — dictWait: они пишутся на диск, и без
// словаря остались бы неверными до следующей своей версии. Проход — лениво через require: people.js сам берёт галерею
const MEMO = 32;
// Раз в столько словарь сверяется с проходом заново: новая версия игры даёт новый проход (у него своя отметка)
const TTL_MS = 10 * 60e3;
const memo = new Map();         // игра → { at, dict }
const pending = new Map();      // игра → Promise(dict | null)
const people = () => require('./people.js');

// Сорванный проход (OOM, обрыв чтения) помнится недолго: через 30 с пробуем снова, а не 10 минут без словаря
const FAIL_MS = 30e3;
function put(id, dict, failed = false) {
    if (memo.size >= MEMO && !memo.has(id)) memo.delete(memo.keys().next().value);
    memo.set(id, { at: Date.now() - (failed ? TTL_MS - FAIL_MS : 0), failed, dict: dict && typeof dict === 'object' && dict.style ? dict : null });
}
function refresh(id) {
    if (pending.has(id)) return pending.get(id);
    // forget во время прохода: результат по старым данным игры в память не кладём (pending уже сброшен)
    const job = Promise.resolve().then(() => people().walkOf(id)).then((w) => {
        if (pending.get(id) !== job) return w && w.dict && w.dict.style ? w.dict : null;
        put(id, w && w.dict, !w && people().walkFailed.has(id));
        return memo.get(id).dict;
    }, () => null).finally(() => { if (pending.get(id) === job) pending.delete(id); });
    pending.set(id, job);
    return job;
}
const fresh = (hit) => !!hit && Date.now() - hit.at <= TTL_MS;

// → словарь или null сразу, без ожидания. wake: false — прохода не будить (сборка галереи: «Кто в сцене» после неё и так его дождётся)
function dictOf(id, { wake = true } = {}) {
    const hit = memo.get(id);
    if (!fresh(hit) && wake) refresh(id).catch(() => {});
    return hit ? hit.dict : null;
}
// → Promise(словарь или null): ждёт проход людей
async function dictWait(id) {
    const hit = memo.get(id);
    return fresh(hit) ? hit.dict : refresh(id);
}
// Игру обновили или тест сменил данные: словарь — заново (people.forget)
const forget = (id) => { memo.delete(id); pending.delete(id); };
// Проход по игре сорвался, и словаря нет: зависящие от него таблицы на диск не пишем (gallery.cast)
const failed = (id) => !!memo.get(id)?.failed;

module.exports = { dictOf, dictWait, forget, failed };

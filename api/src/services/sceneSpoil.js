// «Без спойлеров» в окне «Сцены» всей библиотеки и в поиске по репликам: то же правило, что в галерее игры (frontend: foundScenes.js,
// peopleView.lockOf). Игра закрыта, если человек её начал (в «Пути» есть записи) и общий выбор включён, или он закрыл её сам
// (замок игры хранится в браузере, поэтому приходит с запросом). В закрытой игре видны найденные сцены (событие есть в «Пути») и
// диалоги, остальное — ни кадра, ни названия, ни реплики. Не начатая игра открыта: ничего не найдено потому, что играли не здесь
const personStores = require('../utils/personStores.js');
const sceneUnlock = require('./sceneUnlock.js');
const { startedOf } = require('../utils/runs.js');

const CAP = 400;
// Журнал «Пути» игры читаем не чаще раза в несколько секунд на человека: поиск по репликам шлёт запрос на каждую набранную букву, а игр в библиотеке сотни
const READ_TTL = 5000;
const journals = new Map();   // «человек|игра» → { at, entries }
const cachedRead = (person, id) => {
    const key = `${person?.id || 'owner'}|${id}`;
    const hit = journals.get(key);
    if (hit && Date.now() - hit.at < READ_TTL) return hit.entries;
    if (journals.size > 2000) journals.clear();
    // Ответ — обещание: кладём его самого, чтобы параллельные запросы не читали журнал дважды. Ошибку чтения не держим:
    // иначе 5 секунд игра считалась бы не начатой и открытой при «Без спойлеров»
    const entries = Promise.resolve(personStores.storesFor(person).journal.seenEntries(id))
        .catch((e) => { if (journals.get(key)?.entries === entries) journals.delete(key); throw e; });
    journals.set(key, { at: Date.now(), entries });
    return entries;
};   // замков руками за один запрос: больше библиотека не бывает, а запрос короче

// ids — игры окна; noSpoil — общий выбор; hand — игры, закрытые руками; open — игры, открытые только по себе («выкл» в самой игре). → { locked: Set игр, found: Set «игра|событие» }
async function shutOf(ids, { noSpoil = false, hand = [], open = [], person = null } = {}, entriesOf = null) {
    const byHand = new Set(hand);
    const byOpen = new Set(open);
    const locked = new Set();
    const found = new Set();
    const read = entriesOf || ((id) => cachedRead(person, id));
    for (const id of ids) {
        const mine = byHand.has(id);
        if ((!noSpoil || byOpen.has(id)) && !mine) continue;
        let entries = [];
        try { entries = await read(id); } catch { entries = []; }
        entries = Array.isArray(entries) ? entries : [];
        // «Начата» — то же правило, что у галереи и «Кто есть кто» (runs.startedOf): после короткого пробного запуска игра открыта
        if (!mine && !startedOf(entries)) continue;
        locked.add(id);
        for (const ev of sceneUnlock.foundOf(entries)) found.add(`${id}|${ev}`);
    }
    return { locked, found };
}

// Запрос → { noSpoil, hand, open }: nospoil=1, lock=игра,игра и open=игра,игра (id игры — буквы, цифры, «_», «-», «.»; лишнее выкидываем)
function fromQuery(query, isGameId) {
    const list = (v) => String(typeof v === 'string' ? v : '').split(',').filter((x) => x && isGameId(x)).slice(0, CAP);
    return { noSpoil: query.nospoil === '1', hand: list(query.lock), open: list(query.open) };
}

module.exports = { shutOf, fromQuery };

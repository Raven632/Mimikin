const { AsyncLocalStorage } = require('async_hooks');

// «Файла нет» и «файл не прочитался» — разные вещи. Первое — так сделал автор (карту удалил, базы нет), второе — диск или сервер
// не отдали то, что есть, и всё собранное после этого неполное. Чтение файлов игры разбросано по десятку модулей, и каждый на ошибку
// честно отвечает «пусто»; кому важно отличить (сборка галереи), собирает внутри watch(store, fn): чтения по дороге отмечают
// неудачу в store.fail(что, ошибка), сработавший предел — в store.limit(какой). Вне watch — ничего не меняется
const here = new AsyncLocalStorage();
const watch = (store, fn) => here.run(store, fn);
const note = (what, e = null) => { here.getStore()?.fail(what, e); };
const limit = (name, n = 1) => { here.getStore()?.limit(name, n); };
const watcher = () => here.getStore() || null;

const absent = (e) => e?.code === 'ENOENT' || e?.code === 'ENOTDIR';
// Код системы (EIO, EMFILE), а не самого node (ERR_OUT_OF_RANGE — это битое содержимое файла)
const system = (e) => /^E[A-Z0-9]+$/.test(e?.code || '');
// Проходит само через мгновение: открыто слишком много файлов, нет памяти, занятый или задумавшийся (сетевой) диск
const PASSING = new Set(['EMFILE', 'ENFILE', 'EAGAIN', 'EBUSY', 'EINTR', 'EIO', 'ENOMEM', 'ETIMEDOUT', 'ESTALE']);
const PAUSES = [100, 500];
const PAUSES_MAX = 20;    // столько уже не прочиталось — дело не в мелочи: дальше без пауз, иначе тысяча карт стояла бы десять минут

// Отметка «не прочиталось» — если отказала система, а не «файла нет» и не содержимое
const unread = (what, e) => { if (system(e) && !absent(e)) note(`${what} ${e.code}`); };

// Прочитать, а сорвалось по мелочи — ещё дважды. Не вышло и это не «файла нет» — отметка what (путь внутри игры); ошибка — как была
async function readAgain(what, read) {
    for (let k = 0; ; k++) {
        try { return await read(); } catch (e) {
            if (k < PAUSES.length && PASSING.has(e?.code) && !(here.getStore()?.fails?.size >= PAUSES_MAX)) { await new Promise((r) => setTimeout(r, PAUSES[k])); continue; }
            unread(what, e);
            throw e;
        }
    }
}

module.exports = { watch, note, limit, watcher, unread, readAgain };

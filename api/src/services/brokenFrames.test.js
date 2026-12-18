const { test } = require('node:test');
const assert = require('node:assert/strict');
const { BrokenFrames } = require('./brokenFrames.js');

// «Кадр собран неправильно»: отметка владельца убирает кадр из показа, возврат снимает её, строка в базе остаётся.
// База — подставная: те же запросы, что у настоящей, на Map

const fakeDb = (rows = []) => {
    const table = new Map(rows.map((r) => [`${r.game}\n${r.file}`, { game: r.game, file: r.file, at: r.at, off: r.off }]));
    return {
        table,
        all: async () => [...table.values()],
        run: async (sql, [game, file, at, off]) => { table.set(`${game}\n${file}`, { game, file, at, off }); },
    };
};

test('отмеченный кадр пропадает из выборки, чужие остаются', async () => {
    const db = fakeDb();
    const b = new BrokenFrames(() => db);
    await b.mark('A', '@cg/1', true);
    const rows = [{ game: 'A', file: '@cg/1' }, { game: 'A', file: '@cg/2' }, { game: 'B', file: '@cg/1' }];
    assert.deepEqual(await b.without(rows), [rows[1], rows[2]]);
    assert.deepEqual([...await b.files('A')], ['@cg/1']);
    assert.equal(await b.has('B', '@cg/1'), false);
});

test('ничего не отмечено — тот же массив, без копии', async () => {
    const b = new BrokenFrames(() => fakeDb());
    const rows = [{ game: 'A', file: 'x.png' }];
    assert.equal(await b.without(rows), rows);
});

test('вернуть: кадр снова виден, строка в базе остаётся с off = 1', async () => {
    const db = fakeDb();
    const b = new BrokenFrames(() => db);
    await b.mark('A', 'x.png', true);
    assert.equal((await b.list()).length, 1);
    await b.mark('A', 'x.png', false);
    assert.equal(await b.has('A', 'x.png'), false);
    assert.deepEqual(await b.list(), []);
    assert.equal(db.table.get('A\nx.png').off, 1);
});

test('после перезапуска отметки читаются из базы; убранные из показа только с off = 0', async () => {
    const db = fakeDb([{ game: 'A', file: 'a.png', at: 5, off: 0 }, { game: 'A', file: 'b.png', at: 6, off: 1 }]);
    const b = new BrokenFrames(() => db);
    assert.deepEqual([...await b.files('A')], ['a.png']);
});

test('база не отвечает — показ не ломается: список пуст, потом читается заново', async () => {
    let fail = true;
    const db = { all: async () => { if (fail) throw new Error('нет базы'); return []; }, run: async () => {} };
    const b = new BrokenFrames(() => db);
    assert.deepEqual([...await b.files('A')], []);
    fail = false;
    assert.deepEqual([...await b.files('A')], []);
});

test('ошибка базы не запоминается пустым списком: отметка, поставленная позже, видна', async () => {
    let fail = true;
    const table = [];
    const db = { all: async () => { if (fail) throw new Error('нет базы'); return table; }, run: async () => {} };
    const b = new BrokenFrames(() => db);
    assert.equal(await b.has('A', 'x'), false);
    fail = false;
    table.push({ game: 'A', file: 'x', at: 1, off: 0 });
    assert.equal(await b.has('A', 'x'), true);
});

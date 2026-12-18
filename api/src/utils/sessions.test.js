const test = require('node:test');
const assert = require('node:assert');
const dbService = require('../db/database.js');
const sessions = require('./sessions.js');

// Продление входа (sessions.touch): база поддельная, часы свои
const DAY = 24 * 60 * 60 * 1000;

function rig(t) {
    const rows = [];
    const fake = { run: async (sql, args) => {
        if (!sql.startsWith('UPDATE sessions')) return { changes: 0 };
        const row = rows.find((r) => r.id === args[1] && r.expiresAt === args[2]);
        if (row) row.expiresAt = args[0];
        return { changes: row ? 1 : 0 };
    } };
    const prev = dbService.get;
    dbService.get = () => fake;
    t.after(() => { dbService.get = prev; });
    return rows;
}

test('вход продлевается при использовании не чаще раза в сутки', async (t) => {
    const rows = rig(t);
    const t0 = 1e12;
    const s = { id: 'a', createdAt: t0, expiresAt: t0 + sessions.LIFETIME };
    rows.push(s);
    assert.strictEqual(await sessions.touch(s, t0 + 3600e3), null, 'час спустя — рано');
    assert.strictEqual(await sessions.touch(s, t0 + DAY / 2), null);
    const next = await sessions.touch(s, t0 + 2 * DAY);
    assert.strictEqual(next, t0 + 2 * DAY + sessions.LIFETIME);
    assert.strictEqual(s.expiresAt, next, 'записано в базу');
    assert.strictEqual(await sessions.touch(s, t0 + 2 * DAY + 3600e3), null, 'снова рано');
});

test('вход не живёт дольше потолка от самого входа', async (t) => {
    const rows = rig(t);
    const t0 = 1e12;
    const s = { id: 'b', createdAt: t0, expiresAt: t0 + 170 * DAY };
    rows.push(s);
    assert.strictEqual(await sessions.touch(s, t0 + 160 * DAY), t0 + sessions.MAX_AGE);
    s.expiresAt = t0 + sessions.MAX_AGE;
    assert.strictEqual(await sessions.touch(s, t0 + 179 * DAY), null, 'уже на потолке');
});

test('вход, обмененный со старой куки (короче полного срока), не продлевается', async (t) => {
    const rows = rig(t);
    const t0 = 1e12;
    const s = { id: 'c', createdAt: t0, expiresAt: t0 + 3600e3 };
    rows.push(s);
    assert.strictEqual(await sessions.touch(s, t0 + 1800e3), null);
    assert.strictEqual(s.expiresAt, t0 + 3600e3);
});

test('параллельные запросы: продлевает один, остальные получают null', async (t) => {
    const rows = rig(t);
    const t0 = 1e12;
    const s = { id: 'd', createdAt: t0, expiresAt: t0 + sessions.LIFETIME };
    rows.push(s);
    // Все видят вход с прежним сроком: так приходят запросы, начатые до первой записи
    const seen = { ...s };
    const got = await Promise.all([1, 2, 3].map(() => sessions.touch({ ...seen }, t0 + 2 * DAY)));
    assert.strictEqual(got.filter((x) => x !== null).length, 1);
});

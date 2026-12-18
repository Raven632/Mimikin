// Чистка названий: подсказки клавиш в хвосте, β как версия, скобки до «|», метки сборки, общий читатель System.json
const test = require('node:test');
const assert = require('node:assert');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');
const { cleanTitle, tidyTitle, stripKeyHints, extractVersion } = require('./title.js');
const { readSystem, systemTitle } = require('./gameSystem.js');

const HINTED = 'Starfall Inn ~ Night Visitor ~ β7 - "A" Auto Text - "S" Fast Text - "H" Hide Window - "M" Open Map';

test('stripKeyHints: хвост из подсказок срезается — "A" Action, Action: Key, Key: Action, Press F1', () => {
    assert.strictEqual(stripKeyHints('Game - "A" Auto - "W" Skip'), 'Game');
    assert.strictEqual(stripKeyHints('Title  Z: Confirm  X: Cancel  Shift: Dash'), 'Title');
    assert.strictEqual(stripKeyHints('Title - Dash: Shift - Skip: Ctrl'), 'Title');
    assert.strictEqual(stripKeyHints('Title | Ctrl: Skip'), 'Title', 'одна подсказка с настоящей клавишей');
    assert.strictEqual(stripKeyHints('Title - Press F1 for options'), 'Title');
    assert.strictEqual(stripKeyHints('Title - F5: Restart'), 'Title');
});

test('stripKeyHints: одна слабая подсказка и названия со словами-клавишами не режутся', () => {
    for (const t of ['Mission - "A" Rank', 'Space: Above and Beyond', 'Moss: Press F!', 'Quantum Time Shift', 'Re:Zero - Starting Life',
        'Witch - Alt: Ending', 'Game - Act: 1 - Part: 2', 'Foo - Vol: 1 - Chapter: 2', 'Game - Mode: B - Route: A', 'Escape Room - Part 2', 'Control: The Game', 'Tab - Enter: Void', '']) {
        // «Tab - Enter: Void» — две слабых, но «Void» не клавиша: ни одна не подсказка
        assert.strictEqual(stripKeyHints(t), t, t);
    }
    assert.strictEqual(stripKeyHints('Witch - Alt: Ending - Space: Jump'), 'Witch', 'две слабых вместе — уже подсказки');
    assert.strictEqual(stripKeyHints('X - Y'), 'X - Y', 'слева меньше двух букв — оставляем');
});

test('cleanTitle и tidyTitle: хвост подсказок уходит, β — версия', () => {
    assert.strictEqual(tidyTitle(HINTED), 'Starfall Inn ~ Night Visitor ~');
    assert.strictEqual(cleanTitle(HINTED), 'Starfall Inn');
    assert.strictEqual(extractVersion('Game ~ β7', ''), '7');
    assert.strictEqual(extractVersion('Game α3.1', ''), '3.1');
    assert.strictEqual(tidyTitle('Wake Up β'), 'Wake Up β', 'β без числа — не версия');
});

test('cleanTitle: скобки снимаются до «|», широкие и тильды остаются', () => {
    assert.strictEqual(cleanTitle('Who Keeps the Lighthouse Lamp? v2.11 [Hide Window: Z | X: Fast]'), 'Who Keeps the Lighthouse Lamp?');
    assert.strictEqual(cleanTitle('星の灯台［ログ：Ｌキー | 早送り］'), '星の灯台');
    assert.strictEqual(cleanTitle('Название【English.ver】'), 'Название');
    assert.ok(cleanTitle('Moon Witch （ver2.08）').includes('（'), 'широкие круглые для поиска не трогаем');
});

test('метки сборки win 64 / x64 срезаются и при показе, и в запросе', () => {
    assert.strictEqual(tidyTitle('marlows lantern win 64'), 'marlows lantern');
    assert.strictEqual(cleanTitle('marlows lantern win 64'), 'marlows lantern');
    assert.strictEqual(cleanTitle('Some Game x64'), 'Some Game');
    assert.strictEqual(cleanTitle('Some Game 64-bit'), 'Some Game');
});

test('readSystem: снимает BOM, знает www/, зашифрованный или битый — null', async (t) => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sys-'));
    t.after(() => fsp.rm(dir, { recursive: true, force: true }));
    const put = async (name, rel, body) => { const d = path.join(dir, name, ...rel.split('/').slice(0, -1)); await fsp.mkdir(d, { recursive: true }); await fsp.writeFile(path.join(dir, name, rel), body); };
    await put('bom', 'data/System.json', '﻿{"gameTitle":"Marlow’s Lantern"}');
    await put('www', 'www/data/System.json', '{"gameTitle":"Sky Knight","title1Name":"Title"}');
    await put('enc', 'data/System.json', 'U2FsdGVkX1+abc');
    await put('mz', 'data/System.json', '{"gameTitle":"rmmz template"}');
    assert.strictEqual(await systemTitle(path.join(dir, 'bom')), 'Marlow’s Lantern');
    const www = await readSystem(path.join(dir, 'www'));
    assert.deepStrictEqual([www.data.title1Name, www.root], ['Title', path.join(dir, 'www', 'www')]);
    assert.strictEqual(await readSystem(path.join(dir, 'enc')), null);
    assert.strictEqual(await systemTitle(path.join(dir, 'mz')), '', 'заглушка шаблона — не название');
    assert.strictEqual(await readSystem(path.join(dir, 'нет')), null);
});

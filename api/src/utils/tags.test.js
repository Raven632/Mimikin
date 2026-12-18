const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeTags, shownTag, forgetWarned } = require('./tags.js');
const { namesOf } = require('./catalogTags.js');

// Решение владельца 29.11.2026: на экране теги только по-английски. Незнакомое не по-английски слово на экран не идёт, но остаётся для поиска

test('shownTag: английское — да; не по-английски, которого нет в словаре — нет, и один раз в журнале', () => {
    const was = console.warn;
    const lines = [];
    console.warn = (m) => lines.push(m);
    try {
        forgetWarned();
        assert.equal(shownTag('magic', 'itch'), true);
        assert.equal(shownTag('雪景色', 'vndb'), false);
        assert.equal(shownTag('雪景色', 'vndb'), false);
        assert.equal(shownTag('неизвестное слово', 'steam'), false);
        assert.equal(lines.length, 2, 'каждое слово — один раз');
        assert.match(lines[0], /雪景色.*vndb/);
    } finally { console.warn = was; forgetWarned(); }
});

test('поиск не теряет незнакомое слово: namesOf и normalizeTags его отдают, словарное — по-английски', () => {
    assert.deepEqual(namesOf('неизвестное слово'), ['неизвестное слово']);
    assert.deepEqual(normalizeTags(['雪景色']), ['雪景色']);
    assert.deepEqual(normalizeTags(['магия']), ['magic']);
    assert.equal(shownTag(normalizeTags(['магия'])[0], 'test'), true);
});

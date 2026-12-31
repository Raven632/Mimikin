// Список тестов в package.json пишется руками, а Node молча пропускает названный файл, которого нет, если рядом есть другие: файл
// переименовали или потеряли при слиянии — сотни тестов перестали бы идти, а набор остался бы зелёным. То же с новым файлом, который
// забыли назвать
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const API = path.join(__dirname, '..');

test('список тестов: каждый файл *.test.js в api назван в npm test ровно один раз, и каждый названный есть', () => {
    const found = [];
    const walk = (dir) => {
        for (const e of fs.readdirSync(path.join(API, dir), { withFileTypes: true })) {
            const rel = path.posix.join(dir, e.name);
            if (e.isDirectory() && e.name !== 'node_modules') walk(rel);
            else if (e.isFile() && /\.test\.m?js$/.test(e.name)) found.push(rel);
        }
    };
    walk('');
    const { scripts } = JSON.parse(fs.readFileSync(path.join(API, 'package.json'), 'utf8'));
    const named = `${scripts['test:server']} ${scripts['test:rest']}`.match(/\S+\.test\.m?js/g);
    assert.deepEqual(named.sort(), found.sort());
});

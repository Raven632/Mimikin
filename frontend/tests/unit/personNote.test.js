import test from 'node:test';
import assert from 'node:assert/strict';
import { generate } from 'lean-qr';
import { toSvgPath } from 'lean-qr/extras/svg';
import { isLoopback, isHomeHost, noteAddresses, noteText } from '../../src/personNote.js';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';

test('noteAddresses: loopback отбрасывается, http://x и http://x/ — один адрес, чужие схемы отбрасываются', () => {
  assert.deepEqual(noteAddresses('http://localhost:8080/', []), []);
  assert.deepEqual(noteAddresses('http://127.0.0.1/', ['ftp://x.org', 'javascript:1', 'мусор']), []);
  const a = noteAddresses('http://x.org/', ['http://x.org', 'http://x.org//']);
  assert.deepEqual(a, [{ url: 'http://x.org/', home: false }]);
});

test('noteAddresses: порядок — открытый https, открытый http, домашние; при равенстве — как в списке владельца', () => {
  const a = noteAddresses('http://192.168.1.30/', ['http://100.64.0.2/', 'http://example.org/', 'https://lib.example.org/']);
  assert.deepEqual(a.map((x) => x.url), ['https://lib.example.org/', 'http://example.org/', 'http://100.64.0.2/', 'http://192.168.1.30/']);
  assert.deepEqual(a.map((x) => x.home), [false, false, true, true]);
});

test('isHomeHost: частные сети, имена без точки и домашние зоны — домашние; ts.net и обычные домены — нет', () => {
  for (const h of ['192.168.1.5', '10.0.0.1', '172.20.0.3', '100.100.1.1', '169.254.1.1', 'homeserver', 'nas.local', 'x.home.arpa', 'a.lan', '[fd00::1]']) assert.ok(isHomeHost(h), h);
  for (const h of ['box.tail1.ts.net', 'example.org', '172.32.0.1', '100.128.0.1', '8.8.8.8']) assert.ok(!isHomeHost(h), h);
});

test('isLoopback: ровно те адреса, что раньше проверял PhoneLink', () => {
  for (const h of ['localhost', 'a.localhost', '0.0.0.0', '127.0.0.1', '[::1]']) assert.ok(isLoopback(h), h);
  assert.ok(!isLoopback('192.168.1.5'));
});

const addresses = [{ url: 'https://lib.example.org/', home: false }, { url: 'http://192.168.1.30/', home: true }];
for (const [lang, L] of Object.entries({ ru, en, de })) {
  test(`${lang}: записка содержит логин, имя для других и каждый адрес, без «undefined», не длиннее 8 строк`, () => {
    const text = noteText(L, { name: 'Anna', shown: 'Анечка', fallback: '#2', addresses });
    assert.match(text, /Anna/);
    assert.match(text, /Анечка/);
    for (const a of addresses) assert.ok(text.includes(a.url), a.url);
    assert.ok(!text.includes('undefined'));
    assert.ok(text.split('\n').length <= 8);
    // У человека в «Настройках» одна часть, «Моё», и её названия на экране нет: путь — окно и раздел
    assert.ok(text.includes(L.set_tab_others) && text.includes(L.settings), 'путь «где скрыться»');
  });

  test(`${lang}: без адресов строк адреса нет; пустое имя для других — «#N»; пароль в записку не попадает`, () => {
    const text = noteText(L, { name: 'Anna', shown: '', fallback: '#7', addresses: [], pass: 'secret-123' });
    assert.ok(!text.includes('http'));
    assert.ok(text.includes('#7'));
    assert.ok(!text.includes('secret-123'));
    assert.equal(text.split('\n').length, 5);
  });
}

// Кодировщик — lean-qr, уже в проекте (PhoneLink): проверяем, что адрес записки превращается в непустой рисунок
// и что одинаковый текст даёт один и тот же рисунок, разный — разный
test('QR: адрес даёт векторный путь, зависящий от текста', () => {
  const path = (s) => toSvgPath(generate(s));
  const p = path('https://lib.example.org/');
  assert.match(p, /^M/);
  assert.equal(p, path('https://lib.example.org/'));
  assert.notEqual(p, path('http://192.168.1.30/'));
  assert.ok(generate('https://lib.example.org/').size >= 21);
});

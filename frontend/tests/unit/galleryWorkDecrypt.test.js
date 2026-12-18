import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomBytes, createHash } from 'node:crypto';
import { decrypt, headOf, pngKey, sniffType, plainColor, PNG_HEAD } from '../../src/galleryWork/decrypt.js';

// Расшифровка на устройстве (galleryWork/decrypt.js) — байт в байт как у сервера (api/src/utils/rpgCrypt.js). Файлы
// синтетические: картинок игр тест не читает. Сервер в контейнере фронта может не лежать — тогда сверка с ним мимо
const serverFile = new URL('../../../api/src/utils/rpgCrypt.js', import.meta.url);
const rc = existsSync(serverFile) ? createRequire(import.meta.url)(serverFile.pathname) : null;

const RPGM_HEAD = Buffer.from('5250474d560000000003010000000000', 'hex');
const JPEG_HEAD = Buffer.from('ffd8ffe000104a464946000101000001', 'hex');
const same = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
const xorInto = (buf, at, key, n) => { for (let i = 0; i < n && at + i < buf.length; i++) buf[at + i] ^= key[i % key.length]; };
// Ключ ART — MD5 от encryptionKey и тот же MD5 задом наперёд (как rpgCrypt.artKey)
const artKeyOf = (k) => { const d = createHash('md5').update(k, 'utf8').digest(); return Buffer.concat([d, Buffer.from(d).reverse()]).toString('hex'); };

// Набор синтетических файлов: RPGM и ART, с ключом и без, PNG и JPEG внутри, ключи чужой длины и с мусором, обрезки
function samples() {
  const out = [];
  for (let t = 0; t < 300; t++) {
    const sys = randomBytes(16).toString('hex');
    const body = Buffer.concat([t % 3 === 0 ? JPEG_HEAD : Buffer.from(PNG_HEAD), randomBytes(t % 7 === 0 ? t % 13 : 40 + t)]);
    const rpgm = Buffer.concat([RPGM_HEAD, body]);
    xorInto(rpgm, 16, Buffer.from(sys, 'hex'), 16);
    const art = Buffer.concat([Buffer.from('ART\0ENCRYPTER100FREE\0VERSION\0\0\0\0', 'latin1'), body]);
    const ak = artKeyOf(sys);
    xorInto(art, 32, Buffer.from(ak, 'hex'), 32);
    const keys = [sys, sys.toUpperCase(), '', ak, sys.slice(0, 10), `${sys.slice(0, 6)}zz${sys.slice(8)}`, sys.slice(0, 31), undefined];
    for (const k of keys) {
      out.push({ name: `rpgm ${t} ${k}`, buf: rpgm, key: k });
      out.push({ name: `art ${t} ${k}`, buf: art, key: k });
    }
    out.push({ name: `plain ${t}`, buf: body, key: sys });
    // Обрезки: короче заголовка, заголовок и меньше 16 байт тела, ровно заголовок
    out.push({ name: `cut rpgm ${t}`, buf: rpgm.subarray(0, t % 40), key: sys });
    out.push({ name: `cut art ${t}`, buf: art.subarray(0, t % 60), key: ak });
  }
  return out;
}

test('decrypt, headOf, pngKey — как у сервера на синтетике (RPGM, ART, без ключа, кривые ключи, обрезки)', { skip: !rc && 'api/src рядом нет' }, () => {
  let n = 0;
  for (const s of samples()) {
    const u8 = new Uint8Array(s.buf.buffer.slice(s.buf.byteOffset, s.buf.byteOffset + s.buf.byteLength));
    assert.equal(headOf(u8), rc.headOf(s.buf), `headOf ${s.name}`);
    assert.equal(pngKey(u8), rc.pngKey(s.buf), `pngKey ${s.name}`);
    assert.ok(same(decrypt(u8, s.key), rc.decrypt(s.buf, s.key)), `decrypt ${s.name}`);
    n++;
  }
  assert.ok(n > 4000);
});

test('расшифровка возвращает исходный файл: RPGM с ключом игры, ART с ключом и без (ключ из самой картинки)', () => {
  const sys = randomBytes(16).toString('hex');
  const body = Buffer.concat([Buffer.from(PNG_HEAD), randomBytes(500)]);
  const rpgm = Buffer.concat([RPGM_HEAD, body]);
  xorInto(rpgm, 16, Buffer.from(sys, 'hex'), 16);
  assert.ok(same(decrypt(new Uint8Array(rpgm), sys), body));
  // Без ключа PNG всё равно открывается: ключ из первых 16 байт — это и есть ключ игры
  assert.equal(pngKey(new Uint8Array(rpgm)), sys);
  const art = Buffer.concat([Buffer.from('ART\0ENCRYPTER100FREE\0VERSION\0\0\0\0', 'latin1'), body]);
  xorInto(art, 32, Buffer.from(artKeyOf(sys), 'hex'), 32);
  assert.ok(same(decrypt(new Uint8Array(art), artKeyOf(sys)), body));
  assert.ok(same(decrypt(new Uint8Array(art), ''), body));
  // Не зашифрован — тот же массив, без копии
  const plain = new Uint8Array(body);
  assert.equal(decrypt(plain, sys), plain);
});

test('sniffType: PNG, JPEG, WebP, GIF; незнакомое и пустое — пусто', () => {
  const u = (hex, more = 16) => new Uint8Array([...Buffer.from(hex, 'hex'), ...new Uint8Array(more)]);
  assert.equal(sniffType(u('89504e470d0a1a0a')), 'image/png');
  assert.equal(sniffType(u('ffd8ffe0')), 'image/jpeg');
  assert.equal(sniffType(new Uint8Array([...Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')])), 'image/webp');
  assert.equal(sniffType(new Uint8Array([...Buffer.from('GIF89a', 'latin1'), 0, 0])), 'image/gif');
  assert.equal(sniffType(new Uint8Array([...Buffer.from('RIFF\0\0\0\0WAVE', 'latin1')])), '');
  assert.equal(sniffType(u('424d', 20)), '');
  assert.equal(sniffType(new Uint8Array(0)), '');
  assert.equal(sniffType(null), '');
  // Зашифрованный, но не расшифрованный файл — не картинка
  assert.equal(sniffType(new Uint8Array(RPGM_HEAD)), '');
});

// Блок PNG (CRC не проверяется — подойдёт любой) и сегмент JPEG с длиной
const chunk = (name, data) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(name, 4, 'latin1');
  data.copy(b, 8);
  b.writeUInt32BE(0xdeadbeef, 8 + data.length);
  return b;
};
const seg = (marker, data) => Buffer.concat([Buffer.from([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);

test('plainColor: цветовые пометки PNG (iCCP, gAMA, cHRM, sRGB, cICP) и профиль JPEG вырезаны, остальное байт в байт', () => {
  const sig = Buffer.from(PNG_HEAD.subarray(0, 8));
  const ihdr = chunk('IHDR', Buffer.from('00000004000000040806000000', 'hex'));
  const text = chunk('tEXt', Buffer.from('Software\0test', 'latin1'));
  const idat = chunk('IDAT', randomBytes(64));
  const tail = [chunk('gAMA', Buffer.alloc(4, 1)), chunk('IEND', Buffer.alloc(0))];
  const colored = Buffer.concat([sig, ihdr, chunk('iCCP', randomBytes(300)), chunk('gAMA', Buffer.alloc(4, 7)), chunk('cHRM', randomBytes(32)),
    chunk('sRGB', Buffer.from([0])), text, chunk('cICP', Buffer.from([1, 13, 0, 1])), idat, ...tail]);
  // После картинки (IDAT) не смотрим: там цвет уже ни на что не влияет
  const want = Buffer.concat([sig, ihdr, text, idat, ...tail]);
  assert.ok(same(plainColor(new Uint8Array(colored)), want));
  assert.ok(same(plainColor(new Uint8Array(colored), 'image/png'), want));
  // Пометок нет — тот же массив, без копии
  const clean = new Uint8Array(want);
  assert.equal(plainColor(clean), clean);
  // Обрезанный и кривой файл — как есть, без ошибки
  const cut = new Uint8Array(colored.subarray(0, 40));
  assert.equal(plainColor(cut), cut);
  const junk = new Uint8Array([...PNG_HEAD, 0xff, 0xff, 0xff, 0xff]);
  assert.equal(plainColor(junk), junk);

  const jfif = seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1'));
  const exif = seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), randomBytes(40)]));
  const icc = (n) => seg(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0', 'latin1'), Buffer.from([n, 2]), randomBytes(200)]));
  const fpxr = seg(0xe2, Buffer.concat([Buffer.from('FPXR\0', 'latin1'), randomBytes(20)]));
  const dqt = seg(0xdb, randomBytes(65));
  const scan = Buffer.concat([seg(0xda, randomBytes(10)), randomBytes(100), Buffer.from([0xff, 0xd9])]);
  const soi = Buffer.from([0xff, 0xd8]);
  const jpeg = Buffer.concat([soi, jfif, icc(1), exif, Buffer.from([0xff]), icc(2), fpxr, dqt, scan]);
  assert.ok(same(plainColor(new Uint8Array(jpeg)), Buffer.concat([soi, jfif, exif, Buffer.from([0xff]), fpxr, dqt, scan])));
  const plainJpeg = new Uint8Array(Buffer.concat([soi, jfif, dqt, scan]));
  assert.equal(plainColor(plainJpeg), plainJpeg);
  // Остальные виды — как есть
  const webp = new Uint8Array([...Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')]);
  assert.equal(plainColor(webp), webp);
});

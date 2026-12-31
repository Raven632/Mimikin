import test from 'node:test';
import assert from 'node:assert/strict';
import { filmOrigin, nextFilmIn, nextFilmItem, soundAt, parseMix, sceneOfFrame, FILM_SCALE, FILM_FADE_MS } from '../../src/filmCore.js';

test('filmOrigin: середина лица в вписанной картинке; у края — не за картинкой; без лица — середина', () => {
  // Элемент 1000×600, картинка 800×600 вписана по центру (поля по 100 слева и справа)
  const box = { x: 100, y: 0, w: 800, h: 600 };
  assert.deepEqual(filmOrigin([200, 100, 100, 100], box, 800, 600), { x: 350, y: 150 }, 'середина лица: 250 в картинке + поле 100');
  assert.deepEqual(filmOrigin([-500, 100, 100, 100], box, 800, 600), { x: 100, y: 150 }, 'лицо за левым краем — край картинки, не поля');
  assert.deepEqual(filmOrigin([790, 590, 100, 100], box, 800, 600), { x: 900, y: 600 }, 'у правого нижнего края — в пределах картинки');
  assert.deepEqual(filmOrigin(null, box, 800, 600), { x: 500, y: 300 });
  assert.deepEqual(filmOrigin([], box, 800, 600), { x: 500, y: 300 }, 'пустая рамка — лица нет');
  assert.deepEqual(filmOrigin([1, 2, 3, 4], box, 0, 0), { x: 500, y: 300 }, 'размер кадра неизвестен — середина');
});

test('наезд не больше ×1,1, наплыв секунда (решения владельца)', () => {
  assert.equal(FILM_SCALE, 1.1);
  assert.equal(FILM_FADE_MS, 1000);
});

test('nextFilmIn: годные кадры по кругу, негодные пропускает; свой кадр единственный — null', () => {
  const albums = [{ files: ['a1', 'a2'] }, { files: ['b1'] }, { files: ['c1', 'c2'] }];
  const ok = (_, f) => ['a1', 'b1', 'c2'].includes(f);
  assert.deepEqual(nextFilmIn(albums, { album: 0, index: 0 }, ok), { album: 1, index: 0 }, 'a2 негоден — идём в следующий альбом');
  assert.deepEqual(nextFilmIn(albums, { album: 1, index: 0 }, ok), { album: 2, index: 1 }, 'c1 негоден');
  assert.deepEqual(nextFilmIn(albums, { album: 2, index: 1 }, ok), { album: 0, index: 0 }, 'по кругу');
  assert.equal(nextFilmIn(albums, { album: 0, index: 0 }, (_, f) => f === 'a1'), null, 'годный один — идти некуда');
  assert.equal(nextFilmIn(albums, { album: 0, index: 0 }, () => false), null, 'годных нет — показ обычный');
});

test('nextFilmItem: то же для плоского списка «Избранного»', () => {
  const list = [{ f: 'x', ok: true }, { f: 'y' }, { f: 'z', ok: true }];
  const ok = (it) => !!it.ok;
  assert.equal(nextFilmItem(list, 0, ok), 2);
  assert.equal(nextFilmItem(list, 2, ok), 0);
  assert.equal(nextFilmItem([{ ok: true }], 0, ok), null);
  assert.equal(nextFilmItem([], 0, ok), null);
});

test('parseMix: испорченное — по умолчанию; громкость в пределах; выключенный канал помнится', () => {
  const dflt = { volume: 0.5, music: true, bg: true, voice: true };
  assert.deepEqual(parseMix(null), dflt);
  assert.deepEqual(parseMix('{'), dflt);
  assert.deepEqual(parseMix('7'), dflt);
  assert.deepEqual(parseMix('{"volume":3,"voice":false}'), { volume: 1, music: true, bg: true, voice: false });
  assert.deepEqual(parseMix('{"volume":"x"}'), dflt);
});

test('sceneOfFrame: сцена кадра — гость альбома, где он есть, иначе первая; без сценария — null', () => {
  assert.equal(sceneOfFrame({ key: 'k' }, 0), null);
  assert.deepEqual(sceneOfFrame({ key: 'k', script: true, ev: 'ce5' }, 3), { key: 'k', ev: 'ce5', n: 0, title: '' });
  const album = { key: 'k', script: true, scenes: [{ t: 'Первая', f: [0, 1] }, { t: 'Вторая', f: [2, 3] }] };
  assert.deepEqual(sceneOfFrame(album, 3), { key: 'k', n: 1, title: 'Вторая' });
  assert.deepEqual(sceneOfFrame(album, 9), { key: 'k', n: 0, title: 'Первая' });
  // Кадры 0 и 1 убрал отбор («Не показывать», тег): первый на экране — третий в альбоме
  assert.deepEqual(sceneOfFrame({ ...album, all: ['a', 'b', 'c', 'd'], files: ['c', 'd'] }, 0), { key: 'k', n: 1, title: 'Вторая' });
});

// Сцена: музыка и фон на старте, картинка a, реплика с голосом, картинка b после первой остановки
const data = () => ({
  files: ['a.png', 'b.png'],
  steps: [
    { k: 'snd', kind: 'bgm', f: 'bgm1.ogg', vol: 90 },
    { k: 'snd', kind: 'bgs', f: 'rain.ogg', vol: 50 },
    { k: 'pic', i: 0 },
    { k: 'snd', kind: 'voice', f: 'v1.ogg' },
    { k: 'say', who: '', text: 'раз' },
    { k: 'snd', kind: 'vloop', ch: 2, f: 'breath.ogg' },
    { k: 'snd', kind: 'bgm', f: 'bgm2.ogg' },
    { k: 'pic', i: 1 },
    { k: 'say', who: '', text: 'два' },
    { k: 'stop', kind: 'bgs' },
  ],
});

test('soundAt: звук кадра — петли, что включены к нему; голос реплики сразу после картинки; kinds — что вообще есть в сцене', () => {
  const a = soundAt(data(), 'a.png');
  assert.deepEqual(Object.keys(a.want).sort(), ['bgm', 'bgs'], 'к кадру a музыка и фон; голос по кругу ещё не начался');
  assert.equal(a.want.bgm.f, 'bgm1.ogg');
  assert.equal(a.voice.f, 'v1.ogg', 'голос реплики, что идёт сразу после картинки');
  assert.deepEqual(a.kinds, { music: true, bg: true, voice: true });
  const b = soundAt(data(), 'b.png');
  assert.equal(b.want.bgm.f, 'bgm2.ogg', 'музыка сменилась к кадру b');
  assert.equal(b.want.vloop2.f, 'breath.ogg', 'голос по кругу — со своим каналом');
  assert.equal(b.voice, null, 'голос прежней реплики не повторяется');
  assert.equal(soundAt({ files: [], steps: 'x' }, 'a.png'), null);
  assert.equal(soundAt(null, 'a.png'), null);
  // Фон в несколько слоёв: к кадру играют все, что не остановлены
  const layers = soundAt({ files: ['a.png'], steps: [{ k: 'snd', kind: 'bgs', f: 'rain.ogg' }, { k: 'snd', kind: 'bgs', ch: 2, f: 'wind.ogg' }, { k: 'snd', kind: 'bgs', ch: 3, f: 'fire.ogg' }, { k: 'stop', kind: 'bgs', ch: 3 }, { k: 'pic', i: 0 }, { k: 'say', text: '1' }] }, 'a.png');
  assert.deepEqual(Object.values(layers.want).map((x) => x.f), ['rain.ogg', 'wind.ogg']);
  // Кадра нет в сцене — берём первую картинку
  assert.equal(soundAt(data(), 'нет.png').want.bgm.f, 'bgm1.ogg');
});

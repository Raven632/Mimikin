import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { galleryUrl } from '../../src/apiUrl.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const sources = fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.jsx?$/.test(f)).map((f) => [f, fs.readFileSync(path.join(SRC, f), 'utf8')]);

test('адрес миниатюры WebM — со своей отметкой, у остальных картинок и самого ролика — прежний; мимо galleryUrl миниатюр не просят', () => {
  assert.match(galleryUrl('My Game', 'thumb', 'movies/a b.webm'), /^\/api\/gallery\/My%20Game\/thumb\?f=movies%2Fa%20b\.webm&t=\d+$/);
  assert.equal(galleryUrl('g', 'thumb', 'img/a.png'), '/api/gallery/g/thumb?f=img%2Fa.png');
  assert.equal(galleryUrl('g', 'thumb', '@cg/abc'), '/api/gallery/g/thumb?f=%40cg%2Fabc');
  assert.equal(galleryUrl('g', 'video', 'a.webm'), '/api/gallery/g/video?f=a.webm');
  // Свой адрес миниатюры в окне — это обложка до года из памяти браузера
  assert.deepEqual(sources.filter(([f, s]) => f !== 'apiUrl.js' && /\/api\/gallery\/\$\{[^}]*\}\/(?:thumb|\$\{what\})\?f=/.test(s)).map(([f]) => f), []);
});

test('плеер сцены получает событие альбома (ev) из любого окна: по нему после пересборки находится место, где сцену остановили', () => {
  const players = sources.flatMap(([f, s]) => s.split('<SceneView ').slice(1).map((x) => [f, /album=\{(\{[^}]*\}|[^}]*)\}/.exec(x)?.[1] || '']));
  assert.ok(players.length > 5);
  assert.deepEqual(players.filter(([, album]) => album.startsWith('{') && !/\bev: /.test(album)).map(([f]) => f), []);
});

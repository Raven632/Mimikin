import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// На широком экране страница увеличена (base.css: html { zoom }), и vw, vh, dvh растут вместе с масштабом: просмотр галереи
// высотой 100dvh становился на треть выше окна, кадр уезжал вниз. В стилях — только --vw, --vh и --dvh (они делят на масштаб).
// base.css их и объявляет; frame.css — окно игры, где масштаб снят (zoom: 1/--zoom), там обычные единицы верны
const dir = new URL('../../src/styles/', import.meta.url);
const SKIP = new Set(['base.css', 'frame.css']);

test('стили: размеры от окна — через --vw, --vh, --dvh, а не голыми vw, vh, dvh', () => {
  const found = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.css') && !SKIP.has(f))) {
    // Комментарии не в счёт: в них единицы называют словами
    const text = readFileSync(new URL(name, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?:[dsl]?v[hw]|vmin|vmax)\b/g)) found.push(`${name}:${i + 1} ${m[0]}`);
    });
  }
  assert.deepEqual(found, []);
});

test('base.css объявляет --vw, --vh и --dvh с поправкой на масштаб', () => {
  // Без --dvh calc(100 * var(--dvh)) недействителен, и просмотр галереи молча терял бы высоту
  const base = readFileSync(new URL('base.css', dir), 'utf8');
  for (const v of ['--vw: calc(1vw / var(--zoom))', '--vh: calc(1vh / var(--zoom))', '--dvh: calc(1dvh / var(--zoom))']) assert.ok(base.includes(v), v);
});

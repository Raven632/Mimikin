import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Форма говорит, что это: действие — прямоугольник, отбор — овал, поверх картинок — овал. Правило одно, у .gallery-play
// в gallery.css; раньше каждый экран задавал своё, и одна и та же кнопка была то круглой, то с углами
const STYLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/styles');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
// Панели поверх картинок: внутри них форма может быть и своя (step-pair — «назад» и «дальше» плеера одной сдвоенной кнопкой)
const OVER = /\.(gallery-bar|scene-bar|scene-intro|viewer-more|step-pair)\b/;
const rules = fs.readdirSync(STYLES).filter((n) => n.endsWith('.css')).flatMap((f) => [...strip(fs.readFileSync(path.join(STYLES, f), 'utf8')).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, sel, body]) => ({ f, sel: sel.trim().replace(/\s+/g, ' '), radius: body.match(/border-radius:\s*([^;]+)/)?.[1].trim() })))
  .filter((r) => r.radius);

test('кнопка-действие — прямоугольник; свой радиус у неё только поверх картинок', () => {
  const own = rules.filter((r) => /\.(gallery-play|tag-apply|pics-image|card-pics-more|hw-play|one-scene)\b/.test(r.sel));
  assert.equal(own.find((r) => r.sel === '.gallery-play')?.radius, 'var(--radius-sm)');
  assert.deepEqual(own.filter((r) => r.sel !== '.gallery-play' && !OVER.test(r.sel)).map((r) => `${r.f}: ${r.sel}`), [], 'форма — в правиле .gallery-play, а не у экрана');
});

test('отбор — овал', () => {
  assert.equal(rules.find((r) => r.sel === '.chip')?.radius, 'var(--radius-pill)');
});

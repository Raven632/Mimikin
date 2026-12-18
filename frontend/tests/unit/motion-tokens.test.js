import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Мера движения одна: длительности — токены --t-* из base.css, а не сырые миллисекунды в каждом правиле.
// Иначе при следующей правке опять набирается десяток разных «0.15s» и «0.2s», а уход перестаёт быть быстрее входа.
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const STYLES = path.join(SRC, 'styles');
const files = fs.readdirSync(STYLES).filter((f) => f.endsWith('.css'));
const read = (f) => fs.readFileSync(path.join(STYLES, f), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

const DECL = /(?:^|[;{\s])((?:transition|animation)(?:-duration|-delay)?)\s*:\s*([^;{}]*)/g;
const TIME = /(?<![\w.#-])(\d*\.?\d+)(ms|s)(?![\w-])/g;

// Что можно писать числом: ноль, кадровые «ступеньки» (step-end, steps()), бесконечные циклы и выдержки от секунды
// (подсветка найденной строки, кадр предпросмотра, заглушка автозаполнения) — это не мера входа и ухода; и «1ms !important» —
// правило «Меньше движения», оно как раз сворачивает любую меру
const raw = (css) => {
  const found = [];
  for (const m of strip(css).matchAll(DECL)) {
    const body = m[2];
    if (/step-end|steps\(|infinite|!important/.test(body)) continue;
    for (const t of body.matchAll(TIME)) {
      const ms = parseFloat(t[1]) * (t[2] === 's' ? 1000 : 1);
      if (ms > 0 && ms < 1000) found.push(`${m[1]}: ${body.trim()}`);
    }
  }
  return found;
};

test('в стилях нет сырых длительностей короче секунды — только токены --t-*', () => {
  const bad = files.flatMap((f) => raw(read(f)).map((x) => `${f}: ${x}`));
  assert.deepEqual(bad, []);
});

test('проверка ловит сырую длительность', () => {
  assert.equal(raw('.a { transition: color 0.2s; }').length, 1);
  assert.equal(raw('.a { animation: x 140ms ease; }').length, 1);
  assert.equal(raw('.a { transition: color var(--t-fast); animation: x var(--t-pop) linear; }').length, 0);
  assert.equal(raw('.a { animation: x 1.6s ease-out forwards; }').length, 0);
  assert.equal(raw('.a { transition-duration: 1ms !important; }').length, 0);
});

const tokens = () => Object.fromEntries([...strip(read('base.css')).matchAll(/--(t-[\w-]+):\s*(\d+)ms/g)].map((m) => [m[1], Number(m[2])]));

test('уход всегда быстрее входа: список, тост, окно, лист', () => {
  const t = tokens();
  for (const [out, enter] of [['t-pop-out', 't-pop'], ['t-toast-out', 't-toast'], ['t-win-out', 't-win'], ['t-sheet-out', 't-sheet']]) {
    assert.ok(t[out] > 0 && t[enter] > 0, `нет токена ${out} или ${enter}`);
    assert.ok(t[out] < t[enter], `${out} (${t[out]}) не быстрее ${enter} (${t[enter]})`);
  }
});

test('меры, выбранные владельцем: списки 140/90, тост 140/100, окна 200/140, лист 300/220', () => {
  const t = tokens();
  assert.deepEqual([t['t-pop'], t['t-pop-out'], t['t-toast'], t['t-toast-out'], t['t-win'], t['t-win-out'], t['t-sheet'], t['t-sheet-out']], [140, 90, 140, 100, 200, 140, 300, 220]);
});

test('«Меньше движения»: одно правило на системную настройку и на html.calm', () => {
  const css = strip(read('motion.css'));
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /html\.calm \*/);
});

test('скрипты спрашивают «меньше движения» через motion.js, а не каждый через свой matchMedia', () => {
  const bad = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'locales') walk(p); } else if (/\.(js|jsx)$/.test(e.name) && e.name !== 'motion.js' && fs.readFileSync(p, 'utf8').includes('prefers-reduced-motion')) bad.push(path.relative(SRC, p));
    }
  };
  walk(SRC);
  assert.deepEqual(bad, []);
});

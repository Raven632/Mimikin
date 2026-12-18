import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Палитра — почти чёрный и золото; синий и фиолетовый запрещены (брендбук, 30.11.2026). Старые сине-фиолетовые «чернильные» серые
// и сине-чёрный выбивались из золота; если в стили вернулся один из этих литералов — поверхность опять станет холодной.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STYLES = path.join(HERE, '../../src/styles');
const OLD = ['#1c1a21', '#13111a', '#25222b', '#121016', '#100e12', '#0f0d15', '#2a2530', '#05070b', '#8f9ec7', '#09070b', '#1a1620'];
// То же рисунком: rgba(5,7,11,…) и холодные «почти чёрные» из прошлых палитр
const OLD_RGB = [/rgba?\(\s*5,\s*7,\s*11\b/, /rgba?\(\s*20,\s*18,\s*26\b/, /rgba?\(\s*13,\s*11,\s*18\b/, /rgba?\(\s*10,\s*9,\s*14\b/,
  /rgba?\(\s*11,\s*9,\s*12\b/, /rgba?\(\s*8,\s*6,\s*8\b/, /rgba?\(\s*4,\s*3,\s*5\b/];
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

test('в стилях нет старых сине-фиолетовых серых литералов', () => {
  const bad = [];
  for (const f of fs.readdirSync(STYLES).filter((n) => n.endsWith('.css'))) {
    const css = strip(fs.readFileSync(path.join(STYLES, f), 'utf8')).toLowerCase();
    for (const c of OLD) if (css.includes(c)) bad.push(`${f}: ${c}`);
    for (const re of OLD_RGB) if (re.test(css)) bad.push(`${f}: ${re}`);
  }
  assert.deepEqual(bad, [], 'вместо литералов — токены из base.css (--bg-card, --bg-cover, --track, --surface-plate…)');
});

test('вторичная кнопка — контур: прозрачный фон и золотая рамка', () => {
  const base = strip(fs.readFileSync(path.join(STYLES, 'base.css'), 'utf8'));
  assert.match(base, /--surface-btn:\s*transparent/);
  assert.match(base, /--line-chip:\s*rgba\(201,\s*168,\s*76/);
});

// Цвет литерала → тон (0–360) и насыщенность; нейтральные и тёплые не мешают, синий и фиолетовый — да
const hueOf = (r, g, b) => {
  const mx = Math.max(r, g, b); const mn = Math.min(r, g, b); const d = mx - mn;
  if (!d) return { h: 0, s: 0 };
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: d / (1 - Math.abs(mx + mn - 255) / 255 || 1) / 255 };
};

test('в стилях нет синих и фиолетовых литералов (тон 190–330°, заметная насыщенность)', () => {
  const bad = [];
  for (const f of fs.readdirSync(STYLES).filter((n) => n.endsWith('.css'))) {
    const css = strip(fs.readFileSync(path.join(STYLES, f), 'utf8'));
    for (const m of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gi)) {
      let rgb;
      if (m[1]) { const x = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]; rgb = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)); } else rgb = [m[2], m[3], m[4]].map(Number);
      const { h, s } = hueOf(...rgb);
      if (h >= 190 && h <= 330 && s > 0.1 && Math.max(...rgb) - Math.min(...rgb) > 6) bad.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, [], 'палитра — чёрный и золото: холодных цветов нет, даже тусклых');
});

test('край окна — слоновая кость; цвет строки состояния и манифеста равен странице (--bg-deep)', () => {
  const base = strip(fs.readFileSync(path.join(STYLES, 'base.css'), 'utf8'));
  assert.match(base, /--line-window:\s*rgba\(232,\s*210,\s*160/);
  const deep = base.match(/--bg-deep:\s*(#[0-9a-f]{6})/i)[1].toLowerCase();
  const html = fs.readFileSync(path.join(HERE, '../../index.html'), 'utf8');
  assert.equal(html.match(/name="theme-color" content="(#[0-9a-f]{6})"/i)[1].toLowerCase(), deep);
  const manifest = JSON.parse(fs.readFileSync(path.join(HERE, '../../public/manifest.json'), 'utf8'));
  assert.equal(manifest.theme_color.toLowerCase(), deep);
  assert.equal(manifest.background_color.toLowerCase(), deep);
});

test('пиксельный Tiny5 — только у надписи MIMIKIN (шапка и вход); остальные заголовки — Fira Sans', () => {
  const users = [];
  for (const f of fs.readdirSync(STYLES).filter((n) => n.endsWith('.css'))) {
    const css = strip(fs.readFileSync(path.join(STYLES, f), 'utf8'));
    for (const m of css.matchAll(/([^{}]+)\{[^{}]*var\(--font-pixel\)[^{}]*\}/g)) users.push(`${f}: ${m[1].trim()}`);
    assert.ok(!css.includes('--font-head'), `${f}: --font-head убран, заголовки — --font-ui`);
  }
  assert.deepEqual(users, ['auth.css: .auth-brand-name', 'header.css: .brand-title']);
});

// Охват шире стилей: инлайновые стили в JSX, index.html и окна поверх игры. Пиксельные палитры (аватары, стена героинь) и значки-маскировки
// privacy.js — картинки, а не интерфейс: их цвета нарочно чужие, поэтому не проверяются.
const SRC = path.join(HERE, '../../src');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const SCAN_JS = [...walk(path.join(SRC, 'components')), path.join(HERE, '../../index.html'), path.join(HERE, '../../../api/public/rpg-fixes.js'), path.join(HERE, '../../../api/public/cheats.js')]
  .filter((f) => /\.(jsx?|html)$/.test(f) && fs.existsSync(f));

test('в JSX, index.html и окнах игры нет синих, фиолетовых и бирюзовых литералов (тон 150–330°)', () => {
  const bad = [];
  for (const f of SCAN_JS) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    // Намеренное исключение — «палитра-ок: почему» в той же или предыдущей строке (как в палитре server.test.js):
    // пиксельные аватары в окне игры (rpg-fixes.js) — картинка, а не интерфейс
    const src = lines.filter((l, i) => !/палитра-ок/.test(l) && !(i && /палитра-ок/.test(lines[i - 1]))).join('\n');
    for (const m of src.matchAll(/#([0-9a-f]{6})\b|rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gi)) {
      const rgb = m[1] ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [m[2], m[3], m[4]].map(Number);
      const { h, s } = hueOf(...rgb);
      if (h >= 150 && h <= 330 && s > 0.1 && Math.max(...rgb) - Math.min(...rgb) >= 6) bad.push(`${path.basename(f)}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('чистый чёрный #000 — только --bg-view, рамка игры, маски и тени текста', () => {
  const ok = new Set(['frame.css', 'gallery.css']); // игра и просмотр кадра/сцены: чёрное поле нужно по делу
  const bad = [];
  for (const f of fs.readdirSync(STYLES).filter((n) => n.endsWith('.css') && !ok.has(n))) {
    const css = strip(fs.readFileSync(path.join(STYLES, f), 'utf8'));
    for (const line of css.split('\n')) {
      if (/#000\b(?!0)/.test(line) && !/mask-image|--bg-view:|box-shadow|text-shadow/.test(line)) bad.push(`${f}: ${line.trim().slice(0, 70)}`);
    }
  }
  assert.deepEqual(bad, [], 'поле под кадр — var(--bg-deep); чёрный — var(--bg-view) в просмотре одного кадра');
});

// Контраст по живому base.css: подпись на золоте и заливках ≥ 4,5, линия поля и фокус ≥ 3
test('контраст: --on-gold на золоте и заливках ≥ 4,5; фокус и линия поля ≥ 3', () => {
  const base = strip(fs.readFileSync(path.join(STYLES, 'base.css'), 'utf8'));
  const tok = (n) => { const v = base.match(new RegExp(`--${n}:\\s*(#[0-9a-f]{6})`, 'i')); assert.ok(v, n); return v[1]; };
  const lum = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
  const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const onGold = tok('bg-deep'); // --on-gold: var(--bg-deep)
  for (const n of ['gold', 'gold-press', 'delete', 'danger']) assert.ok(cr(tok(n), onGold) >= 4.5, `${n} ${cr(tok(n), onGold).toFixed(2)}`);
  assert.ok(cr(tok('gold'), tok('bg-deep')) >= 3 && cr(tok('gold'), tok('bg-card')) >= 3);
});

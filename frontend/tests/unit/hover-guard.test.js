import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// На iPhone :hover после касания «залипает» (золотая рамка карточки до следующего касания). Поэтому любое :hover в
// styles/*.css должно стоять внутри @media (hover: hover) или (pointer: fine); отклик на нажатие — через :active.
// :hover внутри :not(...) не считается (это «не под мышью», залипнуть там нечему); @keyframes пропускаем.
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/styles');

// Комментарии и строки заменяем пробелами той же длины, чтобы скобки в них не сбивали разбор
const mask = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, ' '));

const stripNot = (s) => {
  let out = s, prev;
  do { prev = out; out = out.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, ''); } while (out !== prev);
  return out;
};

const GUARD = /@media[^{]*\((?:hover:\s*hover|any-hover:\s*hover|pointer:\s*fine)\)/;

// Листовые правила (без вложенных блоков) вместе с цепочкой вложенных @media/@supports вокруг них
const leafRules = (src) => {
  const m = mask(src), out = [], stack = [];
  let start = 0;
  for (let i = 0; i < m.length; i++) {
    const c = m[i];
    if (c === '{') {
      const top = stack[stack.length - 1];
      if (top) top.hasChild = true;
      stack.push({ prelude: m.slice(start, i).trim(), hasChild: false });
      start = i + 1;
    } else if (c === '}') {
      const t = stack.pop();
      if (t && !t.hasChild) out.push({ selector: t.prelude, ancestors: stack.map((s) => s.prelude) });
      start = i + 1;
    } else if (c === ';') start = i + 1;
  }
  return out;
};

test('в styles/*.css :hover стоит только внутри @media (hover: hover) или (pointer: fine)', () => {
  const bad = [];
  for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith('.css'))) {
    for (const r of leafRules(fs.readFileSync(path.join(DIR, f), 'utf8'))) {
      if (!/:hover/.test(stripNot(r.selector))) continue;
      if (r.ancestors.some((a) => /^@keyframes/.test(a))) continue;
      if (r.ancestors.some((a) => GUARD.test(a))) continue;
      bad.push(`${f}: ${r.selector.replace(/\s+/g, ' ').slice(0, 100)}`);
    }
  }
  assert.deepEqual(bad, [], `:hover вне @media (hover: hover):\n${bad.join('\n')}`);
});

test('разбор видит вложенные @media и @supports', () => {
  const css = '@media (max-width: 500px) { @media (hover: hover) { .a:hover { color: red } } .b:hover { color: red } }\n@supports (display: grid) { .c:hover { color: red } }';
  const flagged = leafRules(css).filter((r) => /:hover/.test(r.selector) && !r.ancestors.some((a) => GUARD.test(a))).map((r) => r.selector);
  assert.deepEqual(flagged, ['.b:hover', '.c:hover']);
});

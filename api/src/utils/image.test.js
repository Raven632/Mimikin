const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

// Образ сервера (Dockerfile). Обычные тесты идут на полном ffmpeg из Debian, а в образе — свой, где есть только перечисленное в
// docker/ffmpeg-flags.txt: новый фильтр или кодек в коде прошёл бы здесь и упал бы только у человека. Поэтому сверяем код со списком
const root = path.join(__dirname, '../../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
// В контейнере dev смонтирована только папка api: проверки идут в CI и на хосте
const skip = !fs.existsSync(path.join(root, 'docker', 'ffmpeg-flags.txt')) && 'нет папки docker рядом';

test('всё, что код просит у ffmpeg, есть в списке сборки (docker/ffmpeg-flags.txt)', { skip }, () => {
    const flags = read('docker/ffmpeg-flags.txt');
    const has = Object.fromEntries(['encoder', 'decoder', 'muxer', 'demuxer', 'indev', 'filter'].map((k) => [k, new Set(new RegExp(`--enable-${k}=(\\S+)`).exec(flags)[1].split(','))]));
    // Имена в командах и в configure расходятся у двоих: декодер libvpx и вход webp_pipe
    const codec = (n) => has.encoder.has(n) || has.decoder.has({ libvpx: 'libvpx_vp8', 'libvpx-vp9': 'libvpx_vp9' }[n] || n);
    const format = (n) => has.muxer.has(n) || has.demuxer.has(n) || has.demuxer.has(`image_${n}`) || has.indev.has(n);
    const src = fs.readdirSync(path.join(root, 'api', 'src'), { recursive: true }).filter((f) => /\.js$/.test(f) && !/\.test\.js$|Fixture\.js$|fakeChild/.test(f));
    const seen = { codec: new Set(), format: new Set(), filter: new Set() };
    for (const f of src) {
        const text = read(path.join('api', 'src', f));
        if (!/'ff(?:mpeg|probe)'/.test(text) && path.basename(f) !== 'sceneCompose.js') continue;
        for (const [, n] of text.matchAll(/'-c:[va]',\s*'([\w-]+)'/g)) { seen.codec.add(n); assert.ok(codec(n), `${f}: кодека ${n} нет в docker/ffmpeg-flags.txt`); }
        for (const [, n] of text.matchAll(/'-f',\s*'([\w-]+)'/g)) { seen.format.add(n); assert.ok(format(n), `${f}: формата ${n} нет в docker/ffmpeg-flags.txt`); }
        for (const line of text.split('\n').filter((l) => !/^\s*\/\//.test(l))) {
            for (const m of line.matchAll(/'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`|"((?:[^"\\]|\\.)*)"/g)) {
                const lit = m[1] ?? m[2] ?? m[3];
                if (lit.includes(':stream=')) continue; // список полей ffprobe, а не фильтры
                // Цепочка фильтров: подстановки и метки [в скобках] убираем, остаются «имя=настройки» через запятую
                const names = [...lit.replace(/\$\{[^}]*\}/g, '9').replace(/'[^']*'/g, 'q').replace(/\[[^\]]*\]/g, ',').split(/[,;]/)]
                    .map((x) => /^([a-z][a-z0-9_]*)(=|$)/.exec(x.trim())).filter(Boolean);
                // Фильтры — и то, что стоит сразу за -vf: новый там бывает один, без знакомых рядом
                const direct = /'-(?:vf|af|filter_complex)',\s*$/.test(line.slice(0, m.index));
                if (!direct && !names.some((x) => x[2] && has.filter.has(x[1]))) continue;
                for (const [, n] of names) { seen.filter.add(n); assert.ok(has.filter.has(n), `${f}: фильтра ${n} нет в docker/ffmpeg-flags.txt («${lit.slice(0, 80)}»)`); }
            }
        }
    }
    // Разбор текста не сломался и правда что-то находит
    for (const n of ['scale', 'overlay', 'blend', 'untile', 'premultiply', 'colorchannelmixer']) assert.ok(seen.filter.has(n), `в коде не нашёлся фильтр ${n}`);
    assert.ok(seen.codec.has('libwebp_anim') && seen.format.has('webp_pipe'));
});

// Тестов в образе нет (.dockerignore): не примонтированный тест npm test на dev не найдёт
// В архиве исходников с GitHub docker-compose.dev.yml нет (.gitattributes)
const noDev = !fs.existsSync(path.join(root, 'docker-compose.dev.yml')) && 'нет docker-compose.dev.yml рядом';
test('docker-compose.dev.yml монтирует каждый тест из корня api', { skip: noDev }, () => {
    const dev = read('docker-compose.dev.yml');
    for (const f of fs.readdirSync(path.join(root, 'api')).filter((n) => /\.test\.m?js$/.test(n))) assert.ok(dev.includes(`- ./api/${f}:/app/api/${f}\n`), `${f} не примонтирован`);
});

// Шаги audit.yml идут под «bash -e»: npm audit при находке кончается кодом 1, и всё, что стоит за ним после «;», не выполнится. Запускаем
// сами строки шагов с подставным npm: отчёт напечатан, а код — всё равно 1
const noAudit = !fs.existsSync(path.join(root, '.github', 'workflows', 'audit.yml')) && 'нет папки .github рядом';
test('audit.yml: нашлась уязвимость — в журнале предупреждение с именем пакета, а шаг красный', { skip: noAudit }, (t) => {
    const steps = [...read('.github/workflows/audit.yml').matchAll(/run: \|\n((?: {8}.*\n)+)/g)].map((m) => m[1]).filter((s) => s.includes('audit-report.js'));
    assert.strictEqual(steps.length, 2, 'сервер и интерфейс');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    fs.writeFileSync(path.join(tmp, 'npm'), '#!/bin/sh\necho \'{"vulnerabilities":{"leaky":{"severity":"high"}}}\'\nexit 1\n', { mode: 0o755 });
    for (const step of steps) {
        const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.replaceAll('/tmp/', `${tmp}/`)],
            { encoding: 'utf8', env: { PATH: `${tmp}:${process.env.PATH}`, GITHUB_WORKSPACE: root, PART: 'сервера' } });
        assert.match(r.stdout, /::warning::.*leaky \(high\)/, r.stderr);
        assert.strictEqual(r.status, 1);
    }
});

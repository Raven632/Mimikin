const fsp = require('fs').promises;
const path = require('path');
const { GAMES_DIR } = require('../config/index.js');
const { readGameJson } = require('./gameData.js');

// Концовка в тексте игры. Считаем концовкой окно сообщения, где ЦЕЛИКОМ название концовки: «BAD END 3», «~ THE END ~»,
// 【バッドエンド】, «おしまい». Слово «end» внутри фразы («in the end…») — не концовка, поэтому ищем по всему окну, а не по
// куску. «Игра окончена», «Выход» и «終了» (пункты меню) сюда не входят. Игра в браузере модули библиотеки не грузит:
// те же две регулярки и разбор лежат в api/public/rpg-fixes.js (ENDING_CORE, ENDING_CUT), тест следит, чтобы совпадали
const ENDING_CUT = /^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu;
const ENDING_CORE = /^(?:(?:the|bad|good|true|normal|happy|sad|bitter(?:sweet)?|secret|hidden|false|best|worst|neutral|final|extra|special|dark|pure|route|plain)\s+){0,2}end(?:e|ing)?(?:\s*(?:no\.?|[#№])?\s*(?:\d{1,3}|[ivx]{1,4})|\s+[a-z])?(?:\s*[:：\-–—]\s*\S.{0,30})?$|^(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\w]{0,10})?(?:エンド|エンディング)\s*[#№＃]?\s*[0-9０-９一二三四五六七八九十]{0,3}$|^(?:おしまい|終わり|終|完|fin|owari)$|^\p{Script=Han}{0,4}(?:结局|結局)\s*[0-9０-９一二三四五六七八九十]{0,3}$|^(?:(?:плохая|хорошая|истинная|нормальная|секретная|скрытая|счастливая|настоящая|обычная)\s+)?(?:конец|концовка)(?:\s*[#№]?\s*\d{1,3})?$/iu;
// Коды окна RPG Maker (\C[2], \I[5], \{, \.) в названии не нужны
const CODES = /\\(?:[A-Za-z]+\[\d*\]|[{}.|!><^$])/g;

// Текст окна сообщения → название концовки (строчными, без рамок) или ''
function endingLabel(text) {
    const flat = String(text ?? '').replace(CODES, '').replace(/\s+/g, ' ').trim();
    if (!flat || flat.length > 48) return '';
    const core = flat.replace(ENDING_CUT, '');
    return core && ENDING_CORE.test(core) ? core.toLowerCase() : '';
}

// Названия концовок в списке команд события: окно сообщения — 101 и идущие за ним 401
function labelsIn(list, into = new Set()) {
    if (!Array.isArray(list)) return into;
    for (let i = 0; i < list.length; i++) {
        if (!list[i] || list[i].code !== 101) continue;
        const lines = [];
        while (list[i + 1] && list[i + 1].code === 401) { lines.push(String(list[i + 1].parameters?.[0] ?? '')); i++; }
        const label = endingLabel(lines.join(' '));
        if (label) into.add(label);
    }
    return into;
}

const dataDirOf = async (root) => {
    for (const rel of [['www', 'data'], ['data']]) {
        const dir = path.join(root, ...rel);
        if ((await fsp.stat(path.join(dir, 'System.json')).catch(() => null))) return dir;
    }
    return null;
};

// Названия концовок, что игра умеет показать: карты и общие события. Папку игры только читаем
async function endingLabels(root) {
    const dir = await dataDirOf(root);
    if (!dir) return new Set();
    const labels = new Set();
    // Общие события — через readGameJson и без списка файлов: у игры с переименованной базой есть только CommonEvents.<ext>
    const names = (await fsp.readdir(dir).catch(() => [])).filter((n) => /^Map\d+\.json$/i.test(n) || /^CommonEvents\.json$/i.test(n));
    if (!names.some((n) => /^CommonEvents\.json$/i.test(n))) names.push('CommonEvents.json');
    for (const n of names) {
        const json = await readGameJson(root, path.join(dir, n));
        if (!json) continue;
        if (Array.isArray(json)) { for (const ce of json) if (ce) labelsIn(ce.list, labels); } else {
            for (const ev of json.events || []) if (ev) for (const page of ev.pages || []) labelsIn(page.list, labels);
        }
    }
    return labels;
}

// Где игра показывает концовки — тот же разбор, что у endingLabels, но с местом: [{ label, map, ev, event }] на карте или
// [{ label, ce, event }] в общем событии; одно название в двух местах — две строки. Порядок — карты по номеру, потом общие события
// Имя события по умолчанию («EV012») и пустое — ''
const eventName = (v) => { const t = String(v ?? '').trim(); return !t || /^(?:EV)?\d+$/i.test(t) ? '' : t; };
async function endingPlaces(root) {
    const dir = await dataDirOf(root);
    if (!dir) return [];
    const out = [];
    const seen = new Set();
    const add = (labels, where) => {
        for (const label of labels) {
            const k = `${label}\n${where.map ? `m${where.map}e${where.ev}` : `ce${where.ce}`}`;
            if (!seen.has(k)) { seen.add(k); out.push({ label, ...where }); }
        }
    };
    const files = await fsp.readdir(dir).catch(() => []);
    const maps = files.map((n) => [n, /^Map(\d+)\.json$/i.exec(n)]).filter(([, m]) => m).map(([n, m]) => [n, Number(m[1])]).sort((a, b) => a[1] - b[1]);
    for (const [n, map] of maps) {
        const json = await readGameJson(root, path.join(dir, n));
        for (const ev of Array.isArray(json?.events) ? json.events : []) {
            if (!ev || !Number.isInteger(ev.id)) continue;
            for (const page of Array.isArray(ev.pages) ? ev.pages : []) if (page) add(labelsIn(page.list), { map, ev: ev.id, event: eventName(ev.name) });
        }
    }
    const ceFile = files.find((n) => /^CommonEvents\.json$/i.test(n)) || 'CommonEvents.json';
    const ces = await readGameJson(root, path.join(dir, ceFile));
    for (const ce of Array.isArray(ces) ? ces : []) if (ce && Number.isInteger(ce.id)) add(labelsIn(ce.list), { ce: ce.id, event: eventName(ce.name) });
    return out;
}

// «Из скольких»: сколько разных названий концовок в данных игры. Одно название («THE END» на всех концовках) ничего не
// говорит о числе — тогда null и надпись без числа. Считаем один раз на игру (кэш по папке игры)
const totals = new Map();
function endingsTotal(id, gamesDir = GAMES_DIR) {
    const root = path.join(gamesDir, path.basename(String(id || '')));
    if (!totals.has(root)) {
        if (totals.size >= 200) totals.delete(totals.keys().next().value);
        totals.set(root, endingLabels(root).then((s) => (s.size >= 2 ? s.size : null), () => { totals.delete(root); return null; }));
    }
    return totals.get(root);
}

module.exports = { endingLabel, labelsIn, endingLabels, endingPlaces, endingsTotal, ENDING_CORE, ENDING_CUT };

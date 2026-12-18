// Один способ прочитать data/System.json игры на MV/MZ: название, титульная картинка. Раньше его читали по-своему три места
// (database.js дважды, scraper.js), и каждое спотыкалось об одно и то же: файл начинается с BOM (JSON.parse падает) или лежит
// в www/data, а не в data. Игра тогда застревала с названием из имени папки («frost woods» вместо «Cobalt Reach’s»)
const fsp = require('fs').promises;
const path = require('path');

// Где лежит System.json: у MV бывает в www/, у MZ — в корне
const SYSTEM_PATHS = [['data', 'System.json'], ['www', 'data', 'System.json']];

// → { data, root } — разобранный System.json и корень игры (папка, где js/ и img/), либо null: файла нет, он зашифрован или битый.
// Папку игры только читаем
async function readSystem(gamePath) {
    for (const rel of SYSTEM_PATHS) {
        try {
            const raw = await fsp.readFile(path.join(gamePath, ...rel), 'utf8');
            const data = JSON.parse(raw.replace(/^﻿/, ''));
            if (data && typeof data === 'object') return { data, root: rel.length === 3 ? path.join(gamePath, 'www') : gamePath };
        } catch (e) {}
    }
    return null;
}

// Название игры из System.json. Пустое — если файла нет или это заглушка «rmmz» шаблона MZ
async function systemTitle(gamePath) {
    const sys = await readSystem(gamePath);
    const t = sys && typeof sys.data.gameTitle === 'string' ? sys.data.gameTitle : '';
    return t && !t.toLowerCase().includes('rmmz') ? t : '';
}

module.exports = { readSystem, systemTitle };

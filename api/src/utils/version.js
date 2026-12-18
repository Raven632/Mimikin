// Сравнение версий игр. Пишут их как попало: «v1.2.3», «0.99a», «Ver.1.02»,
// «v2.4.2.33 FULL + DLCs», «v.260926 Hotfix 2», «Final». Берём первую цепочку чисел
// через точку и букву сразу за ней («0.99a», «v2.18X»); слова вокруг не считаются.
// «1.3» и «1.3.0» — одна версия, «1.10» новее «1.9»

const { extractVersion } = require('./title.js');

function parseVersion(value) {
    const m = String(value || '').toLowerCase().match(/(\d+(?:\.\d+)*)([a-z](?![a-z]))?/);
    if (!m) return null;
    return { nums: m[1].split('.').map(Number), digits: m[1].replace(/\./g, ''), suffix: m[2] || '' };
}

// Дата вместо номера: «2026-08-27», «v.260926», «26.11.20» (ГГ.ММ.ДД — так версии пишут некоторые раздачи). Короткую дату принимаем только
// с настоящим месяцем и днём и не из середины цепочки («1.20.10.25» — номер версии)
const DATE_LIKE = /(?:^|\D)(?:(?:19|20)\d{2}[-./]\d{1,2}[-./]\d{1,2}|\d{6,8})(?:\D|$)|(?:^|[^\d.])\d{2}([.-])(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])(?![\d.]*\d)/;

// Версия как строка для сравнения «записали по-разному»: без регистра, пробелов и приставки «v», «ver.», «version»
const normalizeVersion = (v) => String(v || '').toLowerCase().replace(/\s+/g, '').replace(/^(?:version|ver|v)\.?/, '');

// Все цепочки чисел через точку: «S2 Ch.4 Ep.13» → [[2], [4], [13]]
const chains = (v) => [...String(v || '').matchAll(/\d+(?:\.\d+)*/g)].map((m) => m[0].split('.').map(Number));
const cmpNums = (x, y) => {
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (x[i] || 0) - (y[i] || 0);
        if (d) return d > 0 ? 1 : -1;
    }
    return 0;
};

// Первые цепочки двух версий: «1.09» и «1.0.9», «1.01» и «1.0.1» — одна версия, записанная по-разному
const cmpFirst = (x, y) => {
    if (x.digits === y.digits && x.suffix === y.suffix) return 0;
    const d = cmpNums(x.nums, y.nums);
    if (d) return d;
    return x.suffix === y.suffix ? 0 : x.suffix > y.suffix ? 1 : -1;
};

// Номер с пометкой «v», «ver», «version» не внутри слова: «Ch.1 v0.2.2» → 0.2.2 («Preview 1» и «Rev 2» — не он).
// before — цепочки перед ним: глава, эпизод, сезон («Ch. 1-2 v1.0» → [[1], [2]])
function markedVersion(value) {
    const s = String(value || '').toLowerCase();
    const m = s.match(/(?<![a-z])(?:version|ver|v)\.?\s*(\d+(?:\.\d+)*)([a-z](?![a-z]))?/);
    return m ? { nums: m[1].split('.').map(Number), digits: m[1].replace(/\./g, ''), suffix: m[2] || '', before: chains(s.slice(0, m.index)) } : null;
}
// Главы перед номером по порядку. Нет их — первая глава: «v0.2.3» после «Ch.1 v0.2.2» — та же глава, а «Ch.2 v0.1» после «v0.5» — новая
const cmpBefore = (x, y) => {
    const p = x.length ? x : [[1]], q = y.length ? y : [[1]];
    for (let k = 0; k < Math.max(p.length, q.length); k++) {
        const d = cmpNums(p[k] || [], q[k] || []);
        if (d) return d;
    }
    return 0;
};

// 1 — a новее, -1 — старше, 0 — та же, null — не сравнить (нет чисел, «Final»)
function compareVersions(a, b) {
    const x = parseVersion(a), y = parseVersion(b);
    if (!x || !y) return null;
    // Дату с номером не сравнить: «2026-08-27» на форуме не значит, что наша 1.0.0 старее
    if (DATE_LIKE.test(String(a)) !== DATE_LIKE.test(String(b))) return null;
    const ca = chains(a), cb = chains(b);
    // Цепочек не поровну, и у обеих есть номер с «v»: сначала главы перед номером («Ch. 1-2», «Ep 2», «S2»), потом сам номер. По первой
    // цепочке «Ch.1 v0.2.2» выходила бы новее «v0.2.3» (обновление Moka's Content пропало), а по одним номерам — «Ch. 1 v1.2» новее
    // «Ch. 1-2 v1.0» и «v0.5» новее «Ch.2 v0.1» (новая глава начинает номер заново). Цепочки после номера («v1.0 (Android 12)») — приписка
    const ma = ca.length !== cb.length && markedVersion(a), mb = ma && markedVersion(b);
    if (mb) return cmpBefore(ma.before, mb.before) || cmpFirst(ma, mb);
    const first = cmpFirst(x, y);
    if (first) return first;
    // Первые цепочки равны, а дальше есть ещё («S2 Ch.4 Ep.13» и «S2 Ch.4 Ep.14»): сравниваем и их по порядку. Только когда цепочек поровну:
    // «v1.0 (Android 12)» против «v1.0» — не новая версия
    if (ca.length === cb.length) {
        for (let k = 1; k < ca.length; k++) {
            const d = cmpNums(ca[k], cb[k]);
            if (d) return d;
        }
    }
    return 0;
}

// Версия у себя: вписанная руками, иначе из названия или папки
function installedVersion(row) {
    return row.my_version || extractVersion(row.title, row.id);
}

module.exports = { parseVersion, compareVersions, normalizeVersion, installedVersion };

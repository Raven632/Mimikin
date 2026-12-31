const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { ownSize } = require('../utils/archive.js');

// Уборка ничьих картинок галереи: склейки (_media/<игра>/scenes) и миниатюры (…/gallery), на которые не указывает ни нынешнее оглавление, ни
// его прежняя копия, и сами копии прежних оглавлений (…/was, gallery.js, setAside). Имя файла — от слоёв кадра и правил рисования:
// правила поменялись — кадр получил новый файл, а старый никто больше не спросит. Имена живых считает сама галерея (gallery.js, liveNames)
// тем же кодом, каким их пишет. Стёртый по ошибке кадр соберётся снова, но человек увидит на его месте секунду черноты, поэтому всё
// сомнительное остаётся: файлы моложе OLD_MS, игра, чья галерея строится, ждёт повтора, не читается или собрана старыми правилами

// Проход стирает найденное. Поменяли правило имён (liveNames) или адреса картинок — сначала false: проход посчитает и напишет в журнал,
// что стёр бы, а список сверяют с тем, на что ещё ссылаются файлы и базы
const ERASE = true;
const OLD_MS = 14 * 24 * 3600e3;
// Проход ждёт тишины перед каждой игрой: на занятой машине — не дольше этого
const PASS_MS = 6 * 3600e3;
// Стираем порциями, с передышкой: диск общий с играми
const BATCH = 100;
const PAUSE_MS = 100;
// Только готовые файлы галереи, по виду имени: недописанные (.tmp, .src) убирает tidy, чужого здесь не трогаем
const NAMES = { scenes: /^[0-9a-f]{24}\.webp$/, gallery: /^[0-9a-f]{20}\.webp$/ };

// Отпечаток описаний склеек (gallery-scenes.json) в оглавлении: ставит сборка, сверяет уборка
const printOf = (text, screen) => crypto.createHash('sha1').update(`${text}\n${screen.w}x${screen.h}`).digest('hex').slice(0, 12);

const has = (file) => fsp.stat(file).then(() => true, () => false);
const busy = (gallery, id) => gallery.building.has(id) || gallery.refreshCurrent === id || gallery.refreshQueue.includes(id);

// По каким файлам считали: сменился любой — галерею собрали заново или игру обновили, и список уже не про неё
async function markOf(gallery, id) {
    const files = [gallery.indexPath(id), gallery.scenesPath(id), gallery.retryPath(id), gallery.wasPath(id)];
    return (await Promise.all(files.map((f) => fsp.stat(f).then((st) => `${st.ino}:${st.size}:${st.mtimeMs}`, () => '-')))).join(' ');
}

// Что у игры ничьё: { mark, scenes: [имена], gallery: [имена], was, bytes: { scenes, gallery, was } } или { why } — почему не трогаем. Только
// чтение; зовут через gallery.staleOf — в своём процессе
async function find(gallery, id, now = Date.now()) {
    const dir = path.join(gallery.mediaDir, id);
    const mark = await markOf(gallery, id);
    const index = await gallery.readJson(gallery.indexPath(id));
    if (!Array.isArray(index?.albums) || !index.screen) return { why: 'нет оглавления' };
    if (!gallery.current(index)) return { why: 'собрана старыми правилами' };
    // Сборка вышла со сбоем и ждёт повтора: в оглавлении не всё
    if (index.retryAt || await has(gallery.retryPath(id))) return { why: 'ждёт повтора сборки' };
    const floors = (await fsp.readdir(gallery.floorDir(id)).catch(() => [])).filter((n) => n.endsWith('.png'));
    // Живые имена оглавления ix, чьи описания склеек лежат в file. Описания есть, а не читаются — null: по пустому списку живым не был бы ни
    // один кадр. Их нет — у игры нет склеек (scenesPrint пишет сборка вместе с ними)
    const live = async (ix, file) => {
        const all = await gallery.readJson(file);
        // Описания не от этого оглавления: сервер упал между двумя переименованиями сборки (commitIndex) — живых по ним не узнать
        if (all && ix.scenesPrint && printOf(JSON.stringify(all), ix.screen) !== ix.scenesPrint) return null;
        return all || !(ix.scenesPrint || await has(file)) ? gallery.liveNames(id, ix, all || {}, floors) : null;
    };
    const lists = [await live(index, gallery.scenesPath(id))];
    // Копия прежнего оглавления, пока лежит, держит и свои картинки: по ней возвращаются назад. У игры, которая собралась беднее
    // прежнего (galleryHealth.js, less), копия остаётся и дольше срока
    const was = await fsp.stat(gallery.wasPath(id)).catch(() => null);
    const wasOld = !!was && now - was.mtimeMs > OLD_MS && !index.health?.less;
    if (was && !wasOld) {
        const [prevIndex, prevScenes] = [gallery.indexPath(id), gallery.scenesPath(id)].map((f) => path.join(gallery.wasPath(id), path.basename(f)));
        const prev = await gallery.readJson(prevIndex);
        lists.push(Array.isArray(prev?.albums) && prev.screen ? await live(prev, prevScenes) : null);
    }
    if (lists.includes(null)) return { why: 'не читается' };
    const out = { mark, scenes: [], gallery: [], was: wasOld, bytes: { scenes: 0, gallery: 0, was: wasOld ? await ownSize(gallery.wasPath(id)) : 0 } };
    for (const [kind, ours] of Object.entries(NAMES)) {
        for (const name of await fsp.readdir(path.join(dir, kind)).catch(() => [])) {
            if (!ours.test(name) || lists.some((x) => x[kind].has(name))) continue;
            const st = await fsp.stat(path.join(dir, kind, name)).catch(() => null);
            if (!st?.isFile() || now - st.mtimeMs <= OLD_MS) continue;
            out[kind].push(name);
            out.bytes[kind] += st.size;
        }
    }
    return out;
}

// Стереть найденное (r — ответ find). Галерея начала собираться или уже собралась заново — остановиться. Сколько стёрто
async function erase(gallery, id, r) {
    const same = async () => !busy(gallery, id) && await markOf(gallery, id) === r.mark;
    let n = 0;
    for (const [kind, ours] of Object.entries(NAMES)) {
        for (let i = 0; i < r[kind].length; i += BATCH) {
            if (!(await same())) return n;
            for (const name of r[kind].slice(i, i + BATCH)) {
                if (busy(gallery, id)) return n;
                if (ours.test(name)) { await fsp.rm(path.join(gallery.mediaDir, id, kind, name), { force: true }); n++; }
            }
            await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
        }
    }
    // Последней: отпечаток (mark) — и по ней
    if (r.was && await same()) { await fsp.rm(gallery.wasPath(id), { recursive: true, force: true }); n++; }
    return n;
}

// Один проход по играм библиотеки: по одной, когда людей нет и машина не занята. ids — без корзины и полки (server.js); убрали, пока шёл
// проход, — папки игры уже нет. Итог — одной строкой в журнал. Ответ — { games, scenes, gallery, was, bytes, left, removed }
async function pass(gallery, ids, { on = ERASE } = {}) {
    const until = Date.now() + PASS_MS;
    const sum = { games: 0, scenes: 0, gallery: 0, was: 0, bytes: { scenes: 0, gallery: 0, was: 0 }, left: 0, removed: 0 };
    const skipped = {};
    for (const [i, id] of ids.entries()) {
        // Не дождались тишины или сервер выключается (stopBuilds)
        if (!(await gallery.quietTurn(until)) || gallery.staleHost?.stopped) { sum.left = ids.length - i; break; }
        const why = busy(gallery, id) ? 'галерея строится' : !(await gallery.contentRoot(id)) ? 'нет папки с картинками' : '';
        const r = why ? { why } : await gallery.staleOf(id).catch((e) => { console.warn(`[Галерея] ${id}: ничьи картинки: ${e.message}`); return { why: 'не посчиталась' }; });
        if (r.why) { skipped[r.why] = (skipped[r.why] || 0) + 1; continue; }
        if (!r.scenes.length && !r.gallery.length && !r.was) continue;
        sum.games++;
        for (const kind of ['scenes', 'gallery', 'was']) { sum[kind] += kind === 'was' ? Number(r.was) : r[kind].length; sum.bytes[kind] += r.bytes[kind]; }
        if (on) sum.removed += await erase(gallery, id, r).catch((e) => { console.warn(`[Галерея] ${id}: ничьи картинки: ${e.message}`); return 0; });
    }
    const mb = (n) => `${Math.round(n / 1e6)} МБ`;
    const not = Object.entries(skipped).map(([why, n]) => `${why} — ${n}`).join(', ');
    console.log(`[Галерея] ничьи картинки: склеек ${sum.scenes} (${mb(sum.bytes.scenes)}), миниатюр ${sum.gallery} (${mb(sum.bytes.gallery)}), прежних оглавлений ${sum.was} (${mb(sum.bytes.was)}), игр ${sum.games} из ${ids.length}; `
        + `${on ? `стёрто ${sum.removed}` : 'только подсчёт, ничего не стёрто'}${not ? `; пропущены: ${not}` : ''}${sum.left ? `; не дошли до ${sum.left}` : ''}`);
    return sum;
}

module.exports = { find, erase, pass, printOf, OLD_MS, ERASE };

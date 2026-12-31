// «Дальше похожие»: следующий кадр цепочки — самый похожий на текущий из ещё не показанных, только из кадров строгого отбора
// (strictFrames.of). Вектор кадра и вектора игр — те же, что у поиска «Похожие» (gallery.searchPictures), но здесь не страница
// результатов, а один шаг: поэтому свой короткий проход
const { EMBED_SCALE, EMBED_SIZE } = require('./gallery.js');
const tagsLib = require('./galleryTags.js');

// Копия текущего кадра (вариант без текста, склейка и исходник): косинус выше — не «похожий», а тот же рисунок
const COPY = 0.97;
// Кадр из другой игры берём, если он не хуже лучшего больше чем на столько: цепочка путешествует, а не топчется в одной игре
const OTHER = 0.05;

// Шаг обходит кадры всех открытых человеку игр, а процессор у сервера один: у человека один шаг за раз и не чаще раза в секунду,
// на весь сервер — не больше двух шагов сразу. Зритель просит следующий кадр раз в 3–5 с, так что ему этого хватает
const GAP_MS = 1000;
const MAX_AT_ONCE = 2;

class Drift {
    constructor() { this.deps = null; this.busy = new Set(); this.last = new Map(); this.gap = GAP_MS; }

    // who — ключ человека; → функция «шаг закончен» или null (занято или слишком часто — ответить 429)
    enter(who, now = Date.now()) {
        if (this.busy.has(who) || this.busy.size >= MAX_AT_ONCE || now - (this.last.get(who) || 0) < this.gap) return null;
        this.busy.add(who);
        this.last.set(who, now);
        if (this.last.size > 500) for (const [k, t] of this.last) if (now - t > 60000) this.last.delete(k);
        return () => { this.busy.delete(who); };
    }

    setDependencies(deps) { this.deps = deps; }

    // vec — вектор текущего кадра (Float32, frameVector); ids — игры, которые видит человек; from — { game, file } текущего;
    // seen — [[game, file]] уже показанные; hide — имена скрытых тегов; veilOf(id) — Set закрытых «Не показывать» файлов или null
    // → { game, file, key, score } | null
    async next(vec, ids, { from, seen = [], hide = [], veilOf = null } = {}) {
        const { gallery, strict } = this.deps;
        const shown = new Set(seen.map(([g, f]) => `${g}\n${f}`));
        shown.add(`${from.game}\n${from.file}`);
        const sure = Math.ceil(tagsLib.SURE * 255);
        const tagNames = hide.length ? await gallery.tags.list().catch(() => null) : null;
        const hidden = tagNames ? hide.map((n) => tagNames.indexOf(n)).filter((t) => t >= 0) : [];
        // Альбомы показанных кадров: варианты одного CG не идут подряд (у россыпи альбом общий, там по кадрам)
        let best = null;
        let other = null;
        for (const id of ids) {
            const ok = await strict.of(id);
            if (!ok || !ok.size) continue;
            const mine = await gallery.searchData(id);
            if (!mine || !mine.names.length) continue;
            const taken = new Set();
            for (const key of shown) {
                const cut = key.indexOf('\n');
                const g = key.slice(0, cut);
                const f = key.slice(cut + 1);
                const at = g === id ? ok.get(f) : null;
                if (at && !at.loose) taken.add(at.a);
            }
            const skip = new Set();
            for (const t of hidden) {
                const list = mine.byTag.get(t);
                if (list) for (let k = 0; k < list.rows.length; k++) if (list.ps[k] >= sure) skip.add(list.rows[k]);
            }
            const veil = veilOf ? await veilOf(id) : null;
            const { names, mat } = mine;
            for (let r = 0; r < names.length; r++) {
                const info = ok.get(names[r]);
                if (!info || skip.has(r) || shown.has(`${id}\n${names[r]}`) || (!info.loose && taken.has(info.a)) || veil?.has(names[r])) continue;
                let dot = 0;
                const o = r * EMBED_SIZE;
                for (let i = 0; i < EMBED_SIZE; i++) dot += vec[i] * mat[o + i];
                const near = dot / EMBED_SCALE;
                if (near > COPY) continue;
                const hit = { game: id, file: names[r], key: info.a, score: near };
                if (!best || near > best.score) best = hit;
                if (id !== from.game && (!other || near > other.score)) other = hit;
            }
            // Игр сотня, кадров тысячи: между играми отдаём цикл событий другим запросам
            await new Promise((resolve) => setImmediate(resolve));
        }
        if (!best) return null;
        return other && other.score >= best.score - OTHER ? other : best;
    }
}

module.exports = new Drift();
module.exports.Drift = Drift;

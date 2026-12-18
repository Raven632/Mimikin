// «Дальше похожие»: чистые помощники цепочки кадров (DriftView). Цепочка — [{ game, file, … }] в порядке показа

// Сколько показанных кадров отправляем серверу, чтобы они не шли снова: больше — тело запроса и обход дороже пользы. Сервер
// отвергает seen длиннее 300 (400), поэтому режем ровно здесь; после 300 кадров цепочки самые старые могут показаться снова
export const SEEN_MAX = 300;

// Последние SEEN_MAX разных кадров цепочки (повторы — один раз, порядок как был)
export function seenOf(chain) {
  const out = [];
  const have = new Set();
  for (let i = chain.length - 1; i >= 0 && out.length < SEEN_MAX; i--) {
    const k = `${chain[i].game}\n${chain[i].file}`;
    if (have.has(k)) continue;
    have.add(k);
    out.push([chain[i].game, chain[i].file]);
  }
  return out.reverse();
}

// Тело запроса следующего кадра: от кадра at цепочки
export const driftBody = (chain, at) => ({ game: chain[at].game, f: chain[at].file, seen: seenOf(chain.slice(0, at + 1)) });

// Что показано в остановленной цепочке: новая цепочка с того же кадра берёт это, чтобы не повторяться. Живёт до перезагрузки страницы
let last = null;
export const remember = (chain, at) => { last = { game: chain[at].game, file: chain[at].file, seen: seenOf(chain.slice(0, at + 1)) }; };
// Показанные прежней цепочкой, если новая начинается с кадра, на котором ту остановили; иначе пусто
export const carried = (game, file) => (last && last.game === game && last.file === file ? last.seen : []);

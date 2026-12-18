// Какие запросы к /api не говорят, что человек рядом: окна шлют их сами по таймеру (опросы). Если считать и их, открытая вкладка
// держала бы фоновые сборки галерей вечно (gallery.js, noteHuman)
const POLL = /^\/api\/(?:setup\/status|settings\/(?:jobs|problem-report|relay|journal|helper)|pictures\/queue|helper|relay|deploy|handoff|presence|together|ghosts|invites)(?:\/|$|\?)/;

const isPoll = (method, url) => method === 'GET' && POLL.test(url);

module.exports = { isPoll };

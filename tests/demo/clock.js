// Замороженные часы для сервера на время записи демо (node --require clock.js server.js). Зачем: в ответах сервера
// полно «сейчас» (когда собрана галерея, «проверено», срок корзины, «сегодня» в днях игры), а запись дважды должна
// давать одни и те же байты. Время стоит на DEMO_NOW; сдвигать его не надо — игр во время записи никто не запускает.
// Таймеры (setTimeout) идут как шли: замораживаются только Date и Date.now.
// DEMO_CLOCK=tick — часы идут от DEMO_NOW вперёд. Так запускается второй сервер записи (слова для картинок): разбор кадров
// после ответов модели пересобирает галерею, дождавшись 25 с без вопросов человека (gallery.js untilQuiet), а на стоящих часах
// эти 25 с не наступают никогда. Времени в ответах второго сервера, которые идут в запись, нет — байты те же
const NOW = Date.parse(process.env.DEMO_NOW || '');
if (Number.isNaN(NOW)) throw new Error('DEMO_NOW — не дата: запись без неё не повторить');

const RealDate = Date;
const start = RealDate.now();
const now = process.env.DEMO_CLOCK === 'tick' ? () => NOW + (RealDate.now() - start) : () => NOW;
class FrozenDate extends RealDate {
    constructor(...args) {
        if (args.length === 0) super(now());
        else super(...args);
    }

    static now() { return now(); }
}
global.Date = FrozenDate;

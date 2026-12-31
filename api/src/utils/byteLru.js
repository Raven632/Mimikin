// Память «по весу», а не «по числу»: оглавление галереи — от десятков КБ до 10+ МБ, и «не больше 20 игр» то держало
// лишнее, то выкидывало нужное (лента обходит все игры и каждый раз читала файлы заново). Тот же Map: has/get/set/delete/size/keys
// работают как прежде, поэтому места, где с памятью обращаются как с Map (подмены в тестах, galleryCloud), не меняются.
// Вес записи — её поле bytes; нет поля — запись ничего не весит. Самую свежую запись не выселяем, даже если она одна больше бюджета:
// иначе игра с огромным оглавлением читалась бы с диска на каждый вопрос
class ByteLru extends Map {
    constructor(budget) {
        super();
        this.budget = budget;
        this.total = 0;
    }

    get(key) {
        if (!super.has(key)) return undefined;
        // Прочитанное — в конец: выселяем то, что давно не спрашивали
        const v = super.get(key);
        super.delete(key);
        super.set(key, v);
        return v;
    }

    set(key, value) {
        if (super.has(key)) this.total -= super.get(key)?.bytes || 0;
        super.delete(key);
        super.set(key, value);
        this.total += value?.bytes || 0;
        while (this.total > this.budget && this.size > 1) {
            const oldest = this.keys().next().value;
            this.total -= super.get(oldest)?.bytes || 0;
            super.delete(oldest);
        }
        return this;
    }

    delete(key) {
        if (!super.has(key)) return false;
        this.total -= super.get(key)?.bytes || 0;
        return super.delete(key);
    }

    clear() {
        super.clear();
        this.total = 0;
    }
}

module.exports = { ByteLru };

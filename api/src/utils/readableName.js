// Читаемое имя из служебного, как его набрал автор игры: «barn Talk ByFarmer» → «Barn Talk By Farmer», «shop Job1» → «Shop Job 1».
// Общее правило: служебный предлог, приклеенный к следующему слову («ByFarmer», «ToOdile», «WithSlime»), отделяется; цифры в конце
// отдельно; первая буква заглавная. Прочие заглавные внутри слова не трогаем: «iPhone», «McDonald», «DarkElf» — так задумал автор
function readableName(raw) {
    let s = String(raw || '').replace(/[_]+/g, ' ').trim();
    if (!s) return '';
    s = s.replace(/\b(By|To|With|For|From|And|Of|In|On|At|Into)(?=[A-Z][a-z])/g, '$1 ').replace(/([A-Za-z])(\d+)$/, '$1 $2').replace(/\s+/g, ' ');
    // «iPhone» — заглавная уже стоит второй буквой: так задумано, первую не поднимаем
    return /^[a-z][A-Z]/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

module.exports = { readableName };

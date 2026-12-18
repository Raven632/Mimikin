// Имя, написанное одной каной, → латиницей (Хепберн) или кириллицей (Поливанов). Последняя запасная мера для «Кто есть кто», когда
// ни игра, ни словарь, ни нейросеть имени не дали: японские имена выходят читаемыми (Цугуми, Hina), а западные имена катаканой —
// нет («Rorenzo» вместо Lorenzo), поэтому показ помечен и результат никуда не сохраняется. Кандзи не читаем: имя с ними → ''.
const HEP = {};
const POL = {};
// [кана, Хепберн, Поливанов]; ряд «ya yu yo» после согласной — малые ゃゅょ (digraph ниже)
const ROWS = `あ a а|い i и|う u у|え e э|お o о
か ka ка|き ki ки|く ku ку|け ke кэ|こ ko ко
さ sa са|し shi си|す su су|せ se сэ|そ so со
た ta та|ち chi ти|つ tsu цу|て te тэ|と to то
な na на|に ni ни|ぬ nu ну|ね ne нэ|の no но
は ha ха|ひ hi хи|ふ fu фу|へ he хэ|ほ ho хо
ま ma ма|み mi ми|む mu му|め me мэ|も mo мо
や ya я|ゆ yu ю|よ yo ё
ら ra ра|り ri ри|る ru ру|れ re рэ|ろ ro ро
わ wa ва|を o о|ゐ i и|ゑ e э
が ga га|ぎ gi ги|ぐ gu гу|げ ge гэ|ご go го
ざ za дза|じ ji дзи|ず zu дзу|ぜ ze дзэ|ぞ zo дзо
だ da да|ぢ ji дзи|づ zu дзу|で de дэ|ど do до
ば ba ба|び bi би|ぶ bu бу|べ be бэ|ぼ bo бо
ぱ pa па|ぴ pi пи|ぷ pu пу|ぺ pe пэ|ぽ po по
ゔ vu ву`;
for (const row of ROWS.split('\n')) for (const cell of row.split('|')) { const [k, h, p] = cell.split(' '); HEP[k] = h; POL[k] = p; }
// Сочетания с малой кана: основа + ゃゅょ и «иностранные» (ふぁ, てぃ…)
const DIG = `き kya кя kyu кю kyo кё|し sha ся shu сю sho сё|ち cha тя chu тю cho тё|に nya ня nyu ню nyo нё|ひ hya хя hyu хю hyo хё|み mya мя myu мю myo мё|り rya ря ryu рю ryo рё
ぎ gya гя gyu гю gyo гё|じ ja дзя ju дзю jo дзё|ぢ ja дзя ju дзю jo дзё|び bya бя byu бю byo бё|ぴ pya пя pyu пю pyo пё`;
const DIG_MAP = {};
for (const row of DIG.split('\n')) for (const cell of row.split('|')) {
    const p = cell.split(' ');
    DIG_MAP[p[0]] = { ゃ: [p[1], p[2]], ゅ: [p[3], p[4]], ょ: [p[5], p[6]] };
}
// Малые гласные после согласной: ふぁ fa фа, てぃ ti ти, うぃ wi уи, しぇ she сэ, ちぇ che тэ, じぇ je дзэ
const SMALL = { ふぁ: ['fa', 'фа'], ふぃ: ['fi', 'фи'], ふぇ: ['fe', 'фэ'], ふぉ: ['fo', 'фо'], てぃ: ['ti', 'ти'], でぃ: ['di', 'ди'], とぅ: ['tu', 'ту'], どぅ: ['du', 'ду'],
    うぃ: ['wi', 'уи'], うぇ: ['we', 'уэ'], うぉ: ['wo', 'уо'], しぇ: ['she', 'сэ'], ちぇ: ['che', 'тэ'], じぇ: ['je', 'дзэ'], つぁ: ['tsa', 'цу'], ゔぁ: ['va', 'ва'],
    ゔぃ: ['vi', 'ви'], ゔぇ: ['ve', 'вэ'], ゔぉ: ['vo', 'во'], くぁ: ['kwa', 'ква'], つぇ: ['tse', 'цэ'] };
const VOWEL_RU = /[аиуэоюяёй]$/;

// Катакана → хирагана (ー и ・ остаются)
const hira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

// → { text, ok }: ok — имя целиком кана (пробелы, «・», «ー»); иначе ''. long — «ー» повторяет прежнюю гласную («マリー» — Marii):
// для сверки написаний (people.js, spellOf) «マリ» и «マリー» — разные имена; показу долгота не нужна
function convert(name, ru, long = false) {
    const src = hira(String(name || '').normalize('NFKC').replace(/[・･·]/g, ' ').trim());
    if (!src || !/^[ぁ-ゖー\s]+$/u.test(src) || !/[ぁ-ゖ]/u.test(src)) return '';
    const col = ru ? 1 : 0;
    const words = [];
    for (const w of src.split(/\s+/)) {
        let out = '';
        let double = false;
        const chars = [...w];
        for (let i = 0; i < chars.length; i++) {
            const c = chars[i];
            let syl = '';
            const pair = c + (chars[i + 1] || '');
            if (c === 'っ') { double = true; continue; }
            if (c === 'ー') { if (long && /[aeiou]$/.test(out)) out += out.slice(-1); continue; }
            if (c === 'ん') {
                const next = chars[i + 1];
                syl = ru ? 'н' : 'n';
                if (next && /[ばびぶべぼぱぴぷぺぽまみむめも]/.test(next)) syl = ru ? 'м' : 'm';
                // перед гласной и «я/ю/ё» Хепберн ставит апостроф: «ほんあ» ≠ «ほな»
                if (!ru && next && /[あいうえおやゆよ]/.test(next)) syl += "'";
            } else if (SMALL[pair]) { syl = SMALL[pair][col]; i++; } else if (DIG_MAP[c] && /[ゃゅょ]/.test(chars[i + 1] || '')) { syl = DIG_MAP[c][chars[i + 1]][col]; i++; } else if ((ru ? POL : HEP)[c] !== undefined) {
                syl = (ru ? POL : HEP)[c];
                // Поливанов: «и» после гласной — «й» (ai → ай)
                if (ru && c === 'い' && VOWEL_RU.test(out) && !/[иыэ]$/.test(out)) syl = 'й';
            } else return '';
            if (double && syl) {
                if (ru) syl = (syl[0] === 'ц' ? 'тц' : syl[0] + syl);
                else syl = /^ch/.test(syl) ? `t${syl}` : syl[0] + syl;
                double = false;
            }
            out += syl;
        }
        if (out) words.push(out[0].toUpperCase() + out.slice(1));
    }
    return words.join(' ');
}

const hepburn = (name, { long = false } = {}) => convert(name, false, long);
const polivanov = (name) => convert(name, true);
// Язык интерфейса → способ; en и de читают Хепберна
const romanize = (name, lang) => (lang === 'ru' ? polivanov(name) : hepburn(name));

module.exports = { hepburn, polivanov, romanize, hira };

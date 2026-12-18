// js/plugins.js как данные: записи { name, status, description, parameters } при любом порядке ключей. Редактор RPG Maker пишет
// name первым, а инструменты Drill_up — description первым и все ключи по алфавиту, внутри parameters тоже (у Ashen Crown
// так записаны 238 из 320 строк). Разбор текстом («{"name":…,"status":true» подряд) такие записи не видел или приписывал их
// параметры соседней записи. Сам разбор — pluginList (gametext.js): строгий JSON, потом мягкий (ключи без кавычек, висячие
// запятые). Код плагинов не исполняем
const { pluginList } = require('./gametext.js');

// Список записей или null, если файл не разобрался ни строгим, ни мягким разбором
function pluginEntries(text) {
    const src = String(text || '');
    let list = pluginList(src)?.list;
    // Без «$plugins =» (голый массив) — от первой «[» до последней «]», как разбирали раньше
    if (!Array.isArray(list)) { try { list = JSON.parse(src.slice(src.indexOf('['), src.lastIndexOf(']') + 1)); } catch { list = null; } }
    return Array.isArray(list) ? list.filter((p) => p && typeof p === 'object' && !Array.isArray(p)) : null;
}

// Записи в виде, какой ждали разборы текстом: «"Имя","status":true,"description":…,"parameters":{…}}» — как кусок после split по
// «{"name":», но ровно одна запись и в одном порядке ключей. Не разобрался файл — прежний split: хуже не станет
function pluginParts(text) {
    const list = pluginEntries(text);
    if (!list) return String(text || '').split(/\{\s*["']?name["']?\s*:/).slice(1);
    return list.map((p) => `${JSON.stringify(String(p.name ?? ''))},"status":${p.status === true},"description":${JSON.stringify(String(p.description ?? ''))},"parameters":${JSON.stringify(p.parameters && typeof p.parameters === 'object' ? p.parameters : {})}}`);
}

module.exports = { pluginEntries, pluginParts };

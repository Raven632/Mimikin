// Для audit.yml: из JSON-ответа `npm audit` — предупреждение в аннотациях и строка в сводке (число и имена пакетов).
// Аргументы: файл с ответом и название части («сервера», «интерфейса»). Ничего не нашлось — молчит
const fs = require('fs');
const [file, part] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const v = data.vulnerabilities || {};
const bad = Object.entries(v).filter(([, x]) => ['high', 'critical'].includes(x.severity)).map(([name, x]) => `${name} (${x.severity})`);
if (!bad.length) process.exit(0);
console.log(`::warning::В пакетах ${part} есть уязвимости high и выше: ${bad.length} — ${bad.join(', ')}`);
if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Пакеты ${part}: уязвимости high и выше (${bad.length})\n${bad.map((x) => `- ${x}`).join('\n')}\n`);
}

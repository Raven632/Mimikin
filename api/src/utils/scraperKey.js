// Ключ ScraperAPI: из .env (SCRAPER_API_KEY) или из «Настроек» — общее хранилище ключей в utils/secrets.js
const { secret } = require('./secrets.js');

const scraperKey = () => secret('scraper');

module.exports = { scraperKey };

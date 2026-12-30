// El alojamiento Linux usa el transporte sin navegador. En el Mac se mantiene Chrome.
module.exports = {skipDownload: process.platform === 'linux' || Boolean(process.env.PUPPETEER_SKIP_DOWNLOAD)};

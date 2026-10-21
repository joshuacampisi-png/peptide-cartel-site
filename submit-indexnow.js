/* =====================================================================
   submit-indexnow.js — push every sitemap URL to IndexNow (Bing, Yandex,
   ChatGPT Search, DuckDuckGo, Seznam, Naver) for instant discovery.
   Fully automated: reads sitemap.xml + the key file, POSTs the list.
   Run AFTER deploy (the key file must be live):  node submit-indexnow.js
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const https = require('https');

const HOST = 'www.novapeptidesaustralia.com';
const SITE = 'https://' + HOST;
const key = fs.readFileSync(path.join(__dirname, '.indexnow-key'), 'utf8').trim();

const sitemap = fs.readFileSync(path.join(__dirname, 'sitemap.xml'), 'utf8');
const urlList = (sitemap.match(/<loc>([^<]+)<\/loc>/g) || []).map(m => m.replace(/<\/?loc>/g, ''));

const body = JSON.stringify({
  host: HOST,
  key: key,
  keyLocation: SITE + '/' + key + '.txt',
  urlList: urlList,
});

console.log('Submitting ' + urlList.length + ' URLs to IndexNow (key ' + key.slice(0, 8) + '…)');

const req = https.request({
  hostname: 'api.indexnow.org',
  path: '/indexnow',
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) },
}, (res) => {
  let data = '';
  res.on('data', (c) => data += c);
  res.on('end', () => {
    // 200 / 202 = accepted; 422 = key/url mismatch; 403 = key not found at keyLocation
    console.log('IndexNow response: ' + res.statusCode + (data ? ' ' + data : ''));
    if (res.statusCode === 200 || res.statusCode === 202) console.log('✓ Accepted — Bing + partners will crawl these shortly.');
    else console.log('⚠ Non-success — check the key file is live at ' + SITE + '/' + key + '.txt');
  });
});
req.on('error', (e) => console.error('IndexNow error:', e.message));
req.write(body);
req.end();

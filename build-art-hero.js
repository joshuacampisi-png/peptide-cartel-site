/* =====================================================================
   build-art-hero.js  —  generates a branded 1344x768 article hero image
   (np-assets/art-<key>.jpg) headlessly, so every blog post gets a real
   custom image. No external API: builds an on-brand molecular-network SVG
   then rasterises with rsvg-convert + sips. The build overlays a dark
   green gradient + the eyebrow/H1/dek on top, so this image is a textured
   scientific BACKGROUND (no text, no claims, no fabricated photos).

   Usage:  node build-art-hero.js <key> [accentHex] [seed]
   e.g.    node build-art-hero.js is-retatrutide-legal-australia 2bb673 7
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const W = 1344, H = 768;

// deterministic PRNG so a given (key, seed) always makes the same image
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

function buildSvg(key, accent, seed) {
  const rnd = mulberry32((hashStr(key) ^ (seed * 2654435761)) >>> 0);
  const nodes = [];
  const N = 46;
  for (let i = 0; i < N; i++) nodes.push({ x: rnd() * W, y: rnd() * H, r: 1.6 + rnd() * 3.2 });
  // connect each node to its 2 nearest neighbours (peptide-chain lattice)
  let lines = '';
  for (let i = 0; i < N; i++) {
    const d = nodes.map((n, j) => ({ j, d: (n.x - nodes[i].x) ** 2 + (n.y - nodes[i].y) ** 2 })).filter(o => o.j !== i).sort((a, b) => a.d - b.d).slice(0, 2);
    d.forEach(o => { if (o.j > i) lines += `<line x1="${nodes[i].x.toFixed(1)}" y1="${nodes[i].y.toFixed(1)}" x2="${nodes[o.j].x.toFixed(1)}" y2="${nodes[o.j].y.toFixed(1)}" stroke="#bfe6d2" stroke-opacity="0.18" stroke-width="1.1"/>`; });
  }
  let dots = '';
  nodes.forEach((n, i) => {
    const big = i % 9 === (seed % 9);
    const col = big ? '#' + accent : '#cdeedd';
    const op = big ? 0.92 : (0.28 + rnd() * 0.3);
    if (big) dots += `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${(n.r * 3).toFixed(1)}" fill="#${accent}" opacity="0.18"/>`;
    dots += `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${n.r.toFixed(1)}" fill="${col}" opacity="${op.toFixed(2)}"/>`;
  });
  // a large faded hexagon ring motif, offset to the right (shows under the lighter end of the overlay)
  const hx = W * (0.68 + rnd() * 0.12), hy = H * 0.5, hr = 230;
  let hex = '';
  const pts = [];
  for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; pts.push([hx + hr * Math.cos(a), hy + hr * Math.sin(a)]); }
  hex = `<polygon points="${pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#${accent}" stroke-opacity="0.22" stroke-width="2"/>`;
  const hex2 = `<polygon points="${pts.map(p => [(p[0] - hx) * 0.62 + hx, (p[1] - hy) * 0.62 + hy].map(v => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#bfe6d2" stroke-opacity="0.16" stroke-width="1.4"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#07271c"/><stop offset="0.55" stop-color="#0c3b28"/><stop offset="1" stop-color="#114a33"/>
    </linearGradient>
    <radialGradient id="glow" cx="72%" cy="48%" r="55%">
      <stop offset="0" stop-color="#${accent}" stop-opacity="0.26"/><stop offset="1" stop-color="#${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  ${hex}${hex2}
  <g>${lines}</g>
  <g>${dots}</g>
  <rect width="${W}" height="${H}" fill="#07271c" opacity="0.10"/>
</svg>`;
}

function generate(key, accent, seed) {
  accent = (accent || '2bb673').replace('#', '');
  seed = seed == null ? (hashStr(key) % 97) : Number(seed);
  const svg = buildSvg(key, accent, seed);
  const svgPath = path.join(__dirname, '.tmp-art-' + key + '.svg');
  const pngPath = path.join(__dirname, '.tmp-art-' + key + '.png');
  const jpgPath = path.join(__dirname, 'np-assets', 'art-' + key + '.jpg');
  fs.writeFileSync(svgPath, svg);
  execSync(`rsvg-convert -w ${W} -h ${H} "${svgPath}" -o "${pngPath}"`);
  execSync(`sips -s format jpeg -s formatOptions 82 "${pngPath}" --out "${jpgPath}" >/dev/null 2>&1`);
  fs.unlinkSync(svgPath); fs.unlinkSync(pngPath);
  return jpgPath;
}

if (require.main === module) {
  const [, , key, accent, seed] = process.argv;
  if (!key) { console.error('usage: node build-art-hero.js <key> [accentHex] [seed]'); process.exit(1); }
  const out = generate(key, accent, seed);
  console.log('wrote', out, fs.statSync(out).size, 'bytes');
}
module.exports = { generate };

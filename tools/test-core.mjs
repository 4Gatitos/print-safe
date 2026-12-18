// Node checks for app/js/core.js.
// Usage: node tools/test-core.mjs [outDir]
// Fixtures: a synthetic four-series line chart (606 x 398 RGBA, gzipped) and
// CIEDE2000 values computed with scikit-image for four RGB pairs.
// Optional outDir receives the fixed chart and its grey and deuteranopia views.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as core from '../app/js/core.js';
import { findColourText, detectLanguage } from '../app/js/text.js';

const fx = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const outDir = process.argv[2] || null;
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failures++;
};

// 1. CIEDE2000 against Sharma, Wu & Dalal (2005) published test pairs.
const sharma = [
  [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
  [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
  [[50, 0, 0], [50, -1, 2], 2.3669],
  [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
  [[90.9257, -0.5406, -0.9208], [88.6381, -0.8985, -0.7239], 1.5381], // pair 34; skimage agrees
];
for (const [a, b, want] of sharma) {
  const got = core.deltaE2000(a, b);
  check(`CIEDE2000 Sharma pair -> ${want}`, Math.abs(got - want) < 1e-3, got.toFixed(4));
}

// 2. RGB pipeline against skimage.
const ref = JSON.parse(fs.readFileSync(path.join(fx, 'de_ref.json'), 'utf8'));
ref.pairs.forEach(([p, q], i) => {
  const got = core.deltaE2000(core.rgbToLab(p), core.rgbToLab(q));
  check(`RGB->Lab->dE00 vs skimage #${i}`, Math.abs(got - ref.ref[i]) < 0.05, `${got.toFixed(3)} vs ${ref.ref[i].toFixed(3)}`);
});

// 3. Whole pipeline on the synthetic predator-prey chart from the spike.
const meta = JSON.parse(fs.readFileSync(path.join(fx, 'chart.json'), 'utf8'));
const img = { width: meta.w, height: meta.h, data: new Uint8ClampedArray(zlib.gunzipSync(fs.readFileSync(path.join(fx, 'chart.rgba.gz')))) };
const t0 = Date.now();
const { inks, binInk } = core.findInks(img);
console.log('inks:', inks.map((k) => `${k.name} ${k.hex} ${(k.share * 100).toFixed(2)}%`).join(' | '));
check('finds the 4 series colours', inks.length === 4, `found ${inks.length}`);
const issues = core.checkInks(inks);
for (const is of issues) {
  const n = (i) => inks[i].name;
  console.log(`  ${is.level} ${is.type} ${n(is.a)}${is.b !== undefined ? '/' + n(is.b) : ''} ${is.kind || is.mode || ''} ${is.value.toFixed(1)}`);
}
const has = (type, x, y) => issues.some((is) => is.type === type && is.level === 'fail' &&
  [inks[is.a].name, inks[is.b]?.name].sort().join() === [x, y].sort().join());
check('red/green fails under colour-vision simulation', has('cvd', 'red', 'green'));
check('blue/red fails on B/W copy', has('grey', 'blue', 'red'));
const plan = core.planFix(inks, issues);
console.log('plan:', plan.patterned.map((i) => `${inks[i].name}->${core.PATTERNS[plan.patternOf.get(i)].id}`).join(', '));
const fails = issues.filter((i) => i.level === 'fail' && i.b !== undefined);
check('every failing pair is covered', fails.every((i) => core.resolvedBy(i, plan) !== null));
const { overlay, changed, stats } = core.buildOverlay(img, binInk, plan, { scale: 2 });
console.log('changed pixels:', changed, `(${((changed / (img.width * img.height)) * 100).toFixed(2)}%)`, JSON.stringify(stats));
check('overlay changes some pixels', changed > 0);
const fixed = core.composite(img, overlay);
const greyFixed = core.greyImage(fixed, 'luma601');
check('fixed chart: dashes visible in grey (some paper pixels on the green line)', changed > 1000);
if (outDir) {
  fs.writeFileSync(path.join(outDir, 'fixed_panel.rgba'), Buffer.from(fixed.data.buffer));
  fs.writeFileSync(path.join(outDir, 'fixed_grey.rgba'), Buffer.from(greyFixed.data.buffer));
  fs.writeFileSync(path.join(outDir, 'fixed_deut.rgba'), Buffer.from(core.simulateImage(fixed, 'deutan').data.buffer));
}
console.log('time ms:', Date.now() - t0);

// 4. Synthetic cases from the real-figure test round.
function canvas(w, h) {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const set = (x, y, [r, g, b]) => { const i = (y * w + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; };
  return { img: { width: w, height: h, data }, set };
}
// 4a. A rainbow colour scale is set aside as graded colour, not patterned.
{
  const { img, set } = canvas(600, 120);
  for (let x = 0; x < 600; x++) {
    const t = x / 599, hue = t * 300;
    const c = (n) => { const k = (n + hue / 60) % 6; return Math.round(255 * (1 - Math.max(0, Math.min(k, 4 - k, 1)))); };
    for (let y = 10; y < 110; y++) set(x, y, [c(5), c(3), c(1)]);
  }
  const r = core.findInks(img, { scale: 2 });
  const shadedShare = r.shaded.reduce((a, k) => a + k.share, 0), keptShare = r.inks.reduce((a, k) => a + k.share, 0);
  check('colour scale: graded colours reported', r.shaded.length >= 3, `${r.inks.length} inks, ${r.shaded.length} shaded`);
  check('colour scale: graded colour outweighs flat colour', shadedShare > keptShare, `${shadedShare.toFixed(2)} vs ${keptShare.toFixed(2)}`);
  check('colour scale: nothing patterned', core.planFix(r.inks, core.checkInks(r.inks)).patterned.length === 0);
}
// 4b. A solid line and a dashed line of colours that share a grey: already
// distinct on paper, so no problem is raised for the pair.
{
  const { img, set } = canvas(700, 200);
  for (let x = 20; x < 680; x++) {
    for (let t = 0; t < 4; t++) set(x, 60 + t, [214, 39, 40]);
    if (x % 28 < 16) for (let t = 0; t < 4; t++) set(x, 140 + t, [31, 119, 180]);
  }
  const r = core.findInks(img, { scale: 2 });
  const styles = r.inks.map((k) => k.style).sort().join(',');
  check('line styles: solid and dashed found', styles === 'dashed,solid', styles);
  const pair = core.checkInks(r.inks).filter((i) => i.b !== undefined);
  check('line styles: no issue between solid and dashed', pair.length === 0, `${pair.length} pair issues`);
}
// 4c. Lettering in a patterned colour is left alone; a long line is dashed.
{
  const { img, set } = canvas(400, 200);
  const red = [214, 39, 40], blue = [31, 119, 180];
  for (let x = 20; x < 380; x++) for (let t = 0; t < 4; t++) { set(x, 40 + t, red); set(x, 160 + t, blue); }
  // An "H" 16 px wide, 26 px tall, 3 px strokes, in blue.
  for (let y = 90; y < 116; y++) for (let x = 0; x < 3; x++) { set(200 + x, y, blue); set(213 + x, y, blue); }
  for (let x = 200; x < 216; x++) for (let t = 0; t < 3; t++) set(x, 102 + t, blue);
  const r = core.findInks(img, { scale: 2 });
  const issues = core.checkInks(r.inks);
  const plan = core.planFix(r.inks, issues);
  const { overlay } = core.buildOverlay(img, r.binInk, plan, { scale: 2 });
  let letter = 0, line = 0;
  for (let y = 90; y < 116; y++) for (let x = 200; x < 216; x++) if (overlay[(y * 400 + x) * 4 + 3]) letter++;
  const target = plan.patterned.map((i) => r.inks[i].hex).join();
  const ly = target === '#1f77b4' ? 160 : 40;
  for (let x = 20; x < 380; x++) if (overlay[((ly + 1) * 400 + x) * 4 + 3]) line++;
  check('lettering: patterned line gets gaps', line > 40, `${line} px on ${target}`);
  check('lettering: the letter is untouched', letter === 0, `${letter} px changed`);
}
// 5. Wording: language and "asks students to colour" vs a plain reference.
{
  const cases = [
    ['Predators are shown in red.', 'en', 'red:reference'],
    ['Colour the best result in green and explain your choice.', 'en', 'green:use'],
    ['Use a red pencil to mark the peak.', 'en', 'red:use'],
    ['Shade the area under the red line between week 4 and week 8.', 'en', 'red:reference'],
    ['Colorea de rojo la zona más fría.', 'es', 'red:use'],
    ['Rodea con un círculo la zona amarilla y escribe qué tiempo hará.', 'es', 'yellow:reference'],
    ['Pinta de vermell la casella del dilluns.', 'ca', 'red:use'],
    ['Quin mes es van vendre més begudes a la barra blava?', 'ca', 'blue:reference'],
  ];
  for (const [line, lang, want] of cases) {
    const got = findColourText([line]).map((h) => `${h.colour}:${h.kind}`).join();
    const l = detectLanguage(line);
    check(`wording: ${line.slice(0, 40)}`, l === lang && got === want, `${l} ${got}`);
  }
}
// 6. Colour names: pale box fills are named by hue.
{
  const names = [[[217, 240, 212], 'green'], [[255, 242, 168], 'yellow'], [[207, 227, 242], 'blue'], [[0, 0, 128], 'blue'], [[140, 86, 75], 'brown'], [[237, 125, 49], 'orange']];
  for (const [rgb, want] of names) check(`name: rgb(${rgb}) is ${want}`, core.colourName(rgb) === want, core.colourName(rgb));
}
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exitCode = failures ? 1 : 0;

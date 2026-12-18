// Run the Print-Safe core on everything render.py prepared.
// Usage: node tools/bench/check.mjs <work_dir> [--views] [--with-borderline]
import fs from 'node:fs';
import path from 'node:path';
import * as core from '../../app/js/core.js';

const work = process.argv[2];
const views = process.argv.includes('--views');
const includeWarnings = process.argv.includes('--with-borderline');
const manifest = JSON.parse(fs.readFileSync(path.join(work, 'manifest.json'), 'utf8'));
const results = [];
for (const m of manifest) {
  const data = new Uint8ClampedArray(fs.readFileSync(path.join(work, m.id + '.rgba')));
  const img = { width: m.w, height: m.h, data };
  const t0 = performance.now();
  const { inks, binInk, shaded } = core.findInks(img, { scale: m.scale });
  const issues = core.checkInks(inks);
  const plan = core.planFix(inks, issues, { includeWarnings });
  const { overlay, changed } = core.buildOverlay(img, binInk, plan, { scale: m.scale });
  const ms = performance.now() - t0;
  const fixed = core.composite(img, overlay);
  const n = (i) => inks[i].name + ' ' + inks[i].hex;
  const r = {
    id: m.id, src: m.src, w: m.w, h: m.h, ms: Math.round(ms),
    inks: inks.map((k) => `${k.name} ${k.hex} ${(k.share * 100).toFixed(2)}%${k.style ? ' ' + k.style : ''}`),
    shaded: shaded.map((k) => `${k.name} ${k.hex} ${(k.share * 100).toFixed(2)}%`),
    fails: issues.filter((i) => i.level === 'fail').map((i) => `${i.type}: ${n(i.a)}${i.b !== undefined ? ' / ' + n(i.b) : ''} (${i.value.toFixed(1)}${i.kind ? ' ' + i.kind : ''})`),
    warns: issues.filter((i) => i.level === 'warn').length,
    patterned: plan.patterned.map((i) => `${n(i)} -> ${core.PATTERNS[plan.patternOf.get(i)].id}`),
    changedPct: +((changed / (m.w * m.h)) * 100).toFixed(2),
  };
  results.push(r);
  if (views) {
    const out = {
      orig: img, fixed,
      bw_before: core.greyImage(img), bw_after: core.greyImage(fixed),
      cvd_before: core.simulateImage(img, 'deutan'), cvd_after: core.simulateImage(fixed, 'deutan'),
    };
    for (const [k, v] of Object.entries(out)) fs.writeFileSync(path.join(work, `${m.id}.${k}.rgba`), Buffer.from(v.data.buffer, v.data.byteOffset, v.data.byteLength));
  }
  console.log(`${m.id}: ${inks.length} inks${shaded.length ? ` (+${shaded.length} shaded)` : ''}, ${r.fails.length} fails, ${r.warns} borderline, ${r.patterned.length} patterned, ${r.changedPct}% changed, ${r.ms} ms`);
}
fs.writeFileSync(path.join(work, 'results.json'), JSON.stringify(results, null, 1));

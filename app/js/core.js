// Print-Safe core: colour analysis and minimal pattern fix.
// Pure functions on RGBA pixel buffers ({width, height, data}); no DOM, so it
// also runs in Node for tests.

// ---------------------------------------------------------------------------
// Colour science
// ---------------------------------------------------------------------------

const LIN = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
const ENC_STEPS = 4095;
const ENC = new Uint8ClampedArray(ENC_STEPS + 1);
for (let i = 0; i <= ENC_STEPS; i++) {
  const v = i / ENC_STEPS;
  const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  ENC[i] = Math.round(s * 255);
}

export const toLinear = (c) => LIN[c];
export function encode(v) {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  return ENC[(v * ENC_STEPS + 0.5) | 0];
}

// Machado, Oliveira & Fernandes (2009), severity 1.0, applied in linear RGB.
export const MACHADO = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
export const CVD_KINDS = ['deutan', 'protan', 'tritan'];

export function simulate([r, g, b], kind) {
  const m = MACHADO[kind];
  const R = LIN[r], G = LIN[g], B = LIN[b];
  return [
    encode(m[0][0] * R + m[0][1] * G + m[0][2] * B),
    encode(m[1][0] * R + m[1][1] * G + m[1][2] * B),
    encode(m[2][0] * R + m[2][1] * G + m[2][2] * B),
  ];
}

const XN = 0.95047, YN = 1.0, ZN = 1.08883;
const EPS = Math.pow(6 / 29, 3);
const fLab = (t) => (t > EPS ? Math.cbrt(t) : t / (3 * (6 / 29) * (6 / 29)) + 4 / 29);

export function rgbToLab([r, g, b]) {
  const R = LIN[r], G = LIN[g], B = LIN[b];
  const X = 0.4124564 * R + 0.3575761 * G + 0.1804375 * B;
  const Y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const Z = 0.0193339 * R + 0.119192 * G + 0.9503041 * B;
  const fx = fLab(X / XN), fy = fLab(Y / YN), fz = fLab(Z / ZN);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const lStarOfY = (Y) => 116 * fLab(Y) - 16;
const lStarOfGrey = (v) => lStarOfY(LIN[Math.max(0, Math.min(255, Math.round(v)))]);

const D2R = Math.PI / 180;
export function deltaE2000([L1, a1, b1], [L2, a2, b2]) {
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const Cb7 = Math.pow((C1 + C2) / 2, 7);
  const G = 0.5 * (1 - Math.sqrt(Cb7 / (Cb7 + 6103515625)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const hue = (b, a) => {
    if (a === 0 && b === 0) return 0;
    const h = Math.atan2(b, a) / D2R;
    return h < 0 ? h + 360 : h;
  };
  const h1p = hue(b1, a1p), h2p = hue(b2, a2p);
  const dLp = L2 - L1, dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * D2R);
  const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hbp;
  if (C1p * C2p === 0) hbp = h1p + h2p;
  else if (Math.abs(h1p - h2p) <= 180) hbp = (h1p + h2p) / 2;
  else hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  const T = 1 - 0.17 * Math.cos((hbp - 30) * D2R) + 0.24 * Math.cos(2 * hbp * D2R)
    + 0.32 * Math.cos((3 * hbp + 6) * D2R) - 0.2 * Math.cos((4 * hbp - 63) * D2R);
  const dTheta = 30 * Math.exp(-Math.pow((hbp - 275) / 25, 2));
  const Cbp7 = Math.pow(Cbp, 7);
  const RC = 2 * Math.sqrt(Cbp7 / (Cbp7 + 6103515625));
  const SL = 1 + (0.015 * Math.pow(Lbp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbp - 50, 2));
  const SC = 1 + 0.045 * Cbp, SH = 1 + 0.015 * Cbp * T;
  const RT = -Math.sin(2 * dTheta * D2R) * RC;
  const tl = dLp / SL, tc = dCp / SC, th = dHp / SH;
  return Math.sqrt(tl * tl + tc * tc + th * th + RT * tc * th);
}

// Black-and-white copies: copiers and "print in greyscale" settings convert
// colour to grey in different ways. We check two common conversions (video
// luma, used by most "greyscale" buttons, and CIE luminance) and keep the
// least favourable one.
export const GREY_MODES = {
  luma601: (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b,
  luminance: (r, g, b) => encode(0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b]),
};
export function greyLStars([r, g, b]) {
  return Object.fromEntries(Object.entries(GREY_MODES).map(([k, f]) => [k, lStarOfGrey(f(r, g, b))]));
}
export function worstGreyDelta(c1, c2) {
  const a = greyLStars(c1), b = greyLStars(c2);
  let best = { delta: Infinity, mode: null };
  for (const k of Object.keys(GREY_MODES)) {
    const d = Math.abs(a[k] - b[k]);
    if (d < best.delta) best = { delta: d, mode: k };
  }
  return best;
}

export const hex = ([r, g, b]) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');

// ---------------------------------------------------------------------------
// Colour names (nearest prototype), used for the report and the text check
// ---------------------------------------------------------------------------

const PROTOTYPES = {
  red: ['#d62728', '#ff0000', '#e41a1c', '#c00000', '#cc0000', '#e31a1c', '#ea4335', '#800000'],
  orange: ['#ff7f0e', '#ffa500', '#ed7d31', '#ff8c00', '#fd8d3c', '#ff6d01', '#e97132', '#fdbf6f', '#ffcc99'],
  yellow: ['#ffff00', '#ffd700', '#ffc000', '#ffff33', '#fee08b', '#fbbc04', '#fff2a8'],
  green: ['#2ca02c', '#00a000', '#4daf4a', '#00ff00', '#008000', '#70ad47', '#33a02c', '#34a853', '#196b24', '#ccebc5', '#b2df8a', '#006400'],
  blue: ['#1f77b4', '#0000ff', '#377eb8', '#4472c4', '#1f78b4', '#2b8cbe', '#6baed6', '#4285f4', '#0f9ed5', '#000080', '#156082', '#a6cee3', '#cfe2f3'],
  purple: ['#9467bd', '#800080', '#984ea3', '#7030a0', '#6a3d9a', '#a02b93', '#cab2d6', '#cbc0e6'],
  pink: ['#e377c2', '#ff69b4', '#ff00ff', '#f781bf', '#ffb6c1', '#fbb4ae'],
  brown: ['#8c564b', '#a65628', '#8b4513'],
  teal: ['#17becf', '#008080', '#00ced1', '#46bdc6'],
};
const PROTO_LAB = Object.entries(PROTOTYPES).flatMap(([name, list]) =>
  list.map((h) => ({ name, lab: rgbToLab([1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))) })));

export function colourName(rgb) {
  const lab = rgbToLab(rgb);
  // Pale colours (box fills, highlights) are named by hue alone, so a pale
  // green box is "green" and not "yellow".
  const pale = lab[0] > 78;
  let best = null, bd = Infinity;
  for (const p of PROTO_LAB) {
    if (pale && p.name === 'brown') continue;
    const d = deltaE2000(pale ? [p.lab[0], lab[1], lab[2]] : lab, p.lab);
    if (d < bd) { bd = d; best = p.name; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Ink colours: histogram, clustering, tint merge
// ---------------------------------------------------------------------------

const binOf = (r, g, b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

export function findInks(img, opts = {}) {
  const { width: w, height: h, data } = img;
  const N = w * h;
  const chromaMin = opts.chromaMin ?? 14;
  const count = new Uint32Array(32768);
  const sum = new Float64Array(32768 * 3);
  for (let p = 0, i = 0; p < N; p++, i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const k = binOf(r, g, b);
    count[k]++;
    sum[k * 3] += r; sum[k * 3 + 1] += g; sum[k * 3 + 2] += b;
  }
  const bins = [], greys = [];
  for (let k = 0; k < 32768; k++) {
    if (!count[k]) continue;
    const c = count[k];
    const rgb = [Math.round(sum[k * 3] / c), Math.round(sum[k * 3 + 1] / c), Math.round(sum[k * 3 + 2] / c)];
    const lab = rgbToLab(rgb);
    const chroma = Math.hypot(lab[1], lab[2]);
    if (chroma < chromaMin) {
      // Mid greys can be a data series of their own (Excel's default third
      // colour is grey). Black text, light gridlines and paper are left out.
      if (chroma < 6 && lab[0] >= 45 && lab[0] <= 82) greys.push({ k, c, rgb, lab });
      continue;
    }
    bins.push({ k, c, rgb, lab });
  }
  bins.sort((a, b) => b.c - a.c);
  greys.sort((a, b) => b.c - a.c);

  const minSeed = opts.minSeed ?? Math.max(20, Math.round(N * 0.00004));
  const minInk = opts.minInk ?? Math.max(60, Math.round(N * 0.00012));
  const inks = [];
  const binInk = new Int16Array(32768).fill(-1);

  const lin = (rgb) => rgb.map((v) => LIN[v]);
  const enc = (rgb) => rgb.map((v) => v / 255);
  // Is c ~ a*k + (1-a)*base for some a in [lo, hi]? Returns a, or -1.
  const mixOf = (c, k, base, lo, hi, tol) => {
    let num = 0, den = 0;
    for (let j = 0; j < 3; j++) { num += (c[j] - base[j]) * (k[j] - base[j]); den += (k[j] - base[j]) ** 2; }
    if (den < 1e-6) return -1;
    const a = num / den;
    if (a < lo || a > hi) return -1;
    let res = 0;
    for (let j = 0; j < 3; j++) res += (c[j] - (a * k[j] + (1 - a) * base[j])) ** 2;
    return Math.sqrt(res) < tol ? a : -1;
  };
  // Anti-aliased edges blend an ink with the paper (a tint: same ink) or with
  // another ink where two lines cross (a mix: not an ink of its own).
  // Renderers blend in gamma-encoded sRGB; print and scans are closer to
  // linear light, so both are tried.
  // c ~ a*k + (1-a)*g for a neutral grey g (paper, black or dark-grey ink)?
  const withNeutral = (c, k) => {
    let skk = 0, sk = 0, sck = 0, sc = 0;
    for (let j = 0; j < 3; j++) { skk += k[j] * k[j]; sk += k[j]; sck += c[j] * k[j]; sc += c[j]; }
    const det = 3 * skk - sk * sk;
    if (det < 1e-6) return false;
    const a = (3 * sck - sk * sc) / det;
    const b = (sc - a * sk) / 3;
    if (a < 0.1 || a > 1.08) return false;
    const g = a < 0.98 ? b / (1 - a) : 0.5;
    if (g < -0.05 || g > 1.05) return false;
    let res = 0;
    for (let j = 0; j < 3; j++) res += (c[j] - (a * k[j] + b)) ** 2;
    return Math.sqrt(res) < 0.04;
  };
  const tintOf = (rgb, ink) => withNeutral(enc(rgb), enc(ink.rgb)) || withNeutral(lin(rgb), ink.lin);
  const isBlend = (rgb, count) => {
    const c = enc(rgb);
    for (let i = 0; i < inks.length; i++) {
      for (let j = i + 1; j < inks.length; j++) {
        if (count >= 0.3 * Math.min(inks[i].seed, inks[j].seed)) continue;
        const a = mixOf(c, enc(inks[i].rgb), enc(inks[j].rgb), 0.15, 0.85, 0.05);
        if (a >= 0) return true;
        // Blend of two inks on paper (three-way edge pixels).
        const ci = enc(inks[i].rgb), cj = enc(inks[j].rgb);
        const mid = ci.map((v, n) => (v + cj[n]) / 2);
        if (mixOf(c, mid, [1, 1, 1], 0.15, 1.0, 0.05) >= 0) return true;
      }
    }
    return false;
  };

  const nearest = (lab, pred = () => true) => {
    let best = -1, bd = Infinity;
    for (let j = 0; j < inks.length; j++) {
      if (!pred(inks[j])) continue;
      const d = Math.hypot(lab[0] - inks[j].lab[0], lab[1] - inks[j].lab[1], lab[2] - inks[j].lab[2]);
      if (d < bd) { bd = d; best = j; }
    }
    return [best, bd];
  };
  // Inks in order of closeness, so a tint goes to the ink it is closest to.
  const byDistance = (lab) => inks.map((k, j) => [j, Math.hypot(lab[0] - k.lab[0], lab[1] - k.lab[1], lab[2] - k.lab[2])])
    .sort((x, y) => x[1] - y[1]).map(([j]) => j);
  const seed = (bin, neutral = false) => {
    binInk[bin.k] = inks.length;
    inks.push({ rgb: bin.rgb, lab: bin.lab, lin: lin(bin.rgb), count: bin.c, seed: bin.c, neutral });
  };

  // Pass 1: seeds and near-identical shades. A bin that looks like a tint of
  // an ink (the ink faded towards paper or grey) is only tentative: a lighter
  // or greyer colour can also be a separate series.
  const tentative = new Int16Array(32768).fill(-1);
  const later = [];
  for (const bin of bins) {
    const [best, bd] = nearest(bin.lab);
    if (best >= 0 && bd < 10) { binInk[bin.k] = best; inks[best].count += bin.c; continue; }
    let tint = -1;
    for (const j of byDistance(bin.lab)) if (!inks[j].neutral && bin.c < 0.5 * inks[j].seed && tintOf(bin.rgb, inks[j])) { tint = j; break; }
    if (tint >= 0) { tentative[bin.k] = tint; later.push(bin); continue; }
    if (isBlend(bin.rgb, bin.c)) continue;
    if (bin.c >= minSeed) seed(bin);
    else later.push(bin);
  }

  // Pass 2: a tint is an edge of its ink only if its pixels sit next to that
  // ink on the page (anti-aliasing, blur). Checked within 2 pixels.
  if (later.length) {
    const adj = new Uint32Array(32768), tot = new Uint32Array(32768);
    const offs = [];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (dx || dy) offs.push(dy * w + dx);
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const p = y * w + x, i = p * 4;
        const k = binOf(data[i], data[i + 1], data[i + 2]);
        const j = tentative[k];
        if (j < 0) continue;
        tot[k]++;
        for (const o of offs) {
          const q = (p + o) * 4;
          if (binInk[binOf(data[q], data[q + 1], data[q + 2])] === j) { adj[k]++; break; }
        }
      }
    }
    // Pass 3: confirmed tints join their ink; the rest are colours of their
    // own (largest first), or tints and shades of those.
    const rest = [];
    for (const bin of later) {
      const j = tentative[bin.k];
      if (j >= 0 && tot[bin.k] && adj[bin.k] / tot[bin.k] >= 0.5) { binInk[bin.k] = j; inks[j].count += bin.c; }
      else rest.push(bin);
    }
    rest.sort((x, y) => y.c - x.c);
    for (const bin of rest) {
      const [best, bd] = nearest(bin.lab);
      if (best >= 0 && bd < 10) { binInk[bin.k] = best; inks[best].count += bin.c; continue; }
      if (bin.c >= minSeed && !isBlend(bin.rgb, bin.c)) { seed(bin); continue; }
      let tint = -1;
      for (const j of byDistance(bin.lab)) if (!inks[j].neutral && tintOf(bin.rgb, inks[j])) { tint = j; break; }
      if (tint >= 0) { binInk[bin.k] = tint; inks[tint].count += bin.c; }
    }
  }

  // Grey series, only next to colours and only as large flat groups: the
  // anti-aliased edges of black text are grey too, but spread thinly.
  if (inks.length) {
    const greyMin = Math.max(300, Math.round(N * 0.00015));
    for (const bin of greys) {
      const [best, bd] = nearest(bin.lab, (k) => k.neutral);
      if (best >= 0 && bd < 4) { binInk[bin.k] = best; inks[best].count += bin.c; continue; }
      if (bin.c >= greyMin) seed(bin, true);
    }
  }

  // Merge near-identical inks (slightly different shades of the same colour).
  const parent = inks.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < inks.length; i++) {
    for (let j = i + 1; j < inks.length; j++) {
      if (deltaE2000(inks[i].lab, inks[j].lab) < 5) parent[find(j)] = find(i);
    }
  }
  const roots = new Map();
  inks.forEach((ink, i) => {
    const r = find(i);
    if (!roots.has(r)) roots.set(r, { ...inks[r], count: 0 });
    roots.get(r).count += ink.count;
  });
  const merged = [...roots.entries()].filter(([, v]) => v.count >= minInk).sort((a, b) => b[1].count - a[1].count);
  const remap = new Map(merged.map(([r], idx) => [r, idx]));
  for (let k = 0; k < 32768; k++) {
    if (binInk[k] >= 0) {
      const r = find(binInk[k]);
      binInk[k] = remap.has(r) ? remap.get(r) : -1;
    }
  }
  const out = merged.map(([, v], idx) => ({
    id: idx,
    rgb: v.rgb,
    hex: hex(v.rgb),
    lab: v.lab,
    count: v.count,
    share: v.count / N,
    neutral: !!v.neutral,
    name: v.neutral ? 'grey' : colourName(v.rgb),
  }));
  // Grey inks share their shades with the soft edges of black text. Mark
  // their bins so that labelPixels can leave out grey pixels touching black.
  const neutralBin = new Uint8Array(32768);
  for (let b = 0; b < 32768; b++) if (binInk[b] >= 0 && out[binInk[b]].neutral) neutralBin[b] = 1;
  binInk.neutralBin = neutralBin;
  const kept = markRules(img, dropHalos(img, out, binInk));
  const split = recount(img, dropShaded(img, kept), minInk, opts.scale ?? 2);
  lineStyles(img, split, opts.scale ?? 2);
  return split;
}

// Counts from the pixels each ink really keeps (greys next to black text are
// not theirs); inks left with too few pixels are dropped.
function recount(img, res, minInk, scale) {
  const { inks, binInk } = res;
  if (!inks.length) return res;
  const labels = labelPixels(img, binInk);
  const n = new Float64Array(inks.length);
  for (let p = 0; p < labels.length; p++) if (labels[p] >= 0) n[labels[p]]++;
  const N = img.width * img.height;
  // Once gridlines and text edges are taken out, a grey series is still a
  // long line or a set of bars; what is left of a gridline or of lettering
  // is scraps.
  const greyMin = Math.max(300, Math.round(N * 0.00015));
  const scraps = (k) => {
    if (!k.neutral) return false;
    let long = 0;
    for (const c of components(labels, img.width, img.height, k.id, null)) {
      if (Math.max(c.maxx - c.minx, c.maxy - c.miny) + 1 >= 15 * scale) long += c.area;
    }
    return long < greyMin;
  };
  const drop = new Set(inks.filter((k) => n[k.id] < minInk || scraps(k)).map((k) => k.id));
  inks.forEach((k) => { k.count = n[k.id]; k.share = n[k.id] / N; });
  const out = removeInks(inks, binInk, drop);
  return { ...out, shaded: res.shaded };
}

function removeInks(inks, binInk, drop) {
  if (!drop.size) return { inks, binInk };
  const keep = inks.filter((k) => !drop.has(k.id));
  const remap = new Map(keep.map((k, i) => [k.id, i]));
  for (let b = 0; b < binInk.length; b++) if (binInk[b] >= 0) binInk[b] = remap.has(binInk[b]) ? remap.get(binInk[b]) : -1;
  return { inks: keep.map((k, i) => ({ ...k, id: i })), binInk };
}

// Gridlines, axes, frames and table rules are grey too. Grey pixels on long,
// thin horizontal or vertical runs belong to those, not to a data series:
// they are masked pixel by pixel, so a grey series inside a grey frame keeps
// its own pixels. (A perfectly flat grey line is masked as well.)
function markRules(img, { inks, binInk }) {
  const greys = new Set(inks.filter((k) => k.neutral).map((k) => k.id));
  if (!greys.size) return { inks, binInk };
  const { width: w, height: h } = img;
  const labels = labelPixels(img, binInk);
  const hrun = new Int32Array(w * h), vrun = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      const k = labels[y * w + x];
      let e = x + 1;
      while (e < w && labels[y * w + e] === k) e++;
      if (greys.has(k)) for (let i = x; i < e; i++) hrun[y * w + i] = e - x;
      x = e;
    }
  }
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      const k = labels[y * w + x];
      let e = y + 1;
      while (e < h && labels[e * w + x] === k) e++;
      if (greys.has(k)) for (let i = y; i < e; i++) vrun[i * w + x] = e - y;
      y = e;
    }
  }
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (!greys.has(labels[p])) continue;
    if ((hrun[p] >= 20 && vrun[p] <= 4) || (vrun[p] >= 20 && hrun[p] <= 4)) mask[p] = 1;
  }
  binInk.ruleMask = mask;
  return { inks, binInk };
}

// Colour gradients, heat maps, shaded relief and photos: the colour blends
// gradually into its neighbours instead of ending at a sharp edge. Patterns
// on such a colour come out patchy and say nothing, so these colours are set
// aside (and reported) rather than checked. Edges into paper or dark text do
// not count: a pale fill next to white paper is not a gradient.
function dropShaded(img, { inks, binInk }) {
  if (!inks.length) return { inks, binInk, shaded: [] };
  const { width: w, height: h, data } = img;
  const labels = labelPixels(img, binInk);
  const labOf = new Map();
  const lab = (p) => {
    const i = p * 4, k = binOf(data[i], data[i + 1], data[i + 2]);
    let v = labOf.get(k);
    if (!v) { v = rgbToLab([data[i] | 4, data[i + 1] | 4, data[i + 2] | 4]); labOf.set(k, v); }
    return v;
  };
  const soft = new Float64Array(inks.length), edge = new Float64Array(inks.length);
  const S = 3;
  for (let y = S; y < h - S; y++) {
    for (let x = S; x < w - S; x++) {
      const p = y * w + x, k = labels[p];
      if (k < 0) continue;
      for (const o of [1, -1, w, -w]) {
        if (labels[p + o] === k) continue;
        const q = p + S * o;
        if (labels[q] === k) continue;
        edge[k]++;
        const b = lab(q);
        if (b[0] < 25 || (b[0] > 94 && Math.hypot(b[1], b[2]) < 6)) continue;
        const a = lab(p);
        if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 22) soft[k]++;
      }
    }
  }
  const drop = new Set(inks.filter((k) => edge[k.id] >= 50 && soft[k.id] / edge[k.id] >= 0.4).map((k) => k.id));
  const shaded = inks.filter((k) => drop.has(k.id)).map(({ hex, name, share }) => ({ hex, name, share }));
  return { ...removeInks(inks, binInk, drop), shaded };
}

// Lines that already have a style of their own: an ink drawn mostly as many
// short pieces is a dashed or dotted line, and needs no pattern to stand
// apart from a solid one.
function lineStyles(img, { inks, binInk }, scale) {
  if (!inks.length) return;
  const { width: w, height: h } = img;
  const labels = labelPixels(img, binInk);
  for (const k of inks) {
    const comps = components(labels, w, h, k.id, null);
    let total = 0, shortPix = 0;
    const spans = [];
    for (const c of comps) {
      total += c.area;
      const span = Math.max(c.maxx - c.minx, c.maxy - c.miny) + 1;
      if (span < 12 * scale && c.area >= 2) { shortPix += c.area; spans.push(span); }
    }
    const thick = (2 * total) / Math.max(1, comps.reduce((a, c) => a + c.perim, 0));
    if (thick > 4.5 * scale) continue;
    if (spans.length >= 6 && shortPix / total >= 0.6) {
      spans.sort((a, b) => a - b);
      k.dash = spans[spans.length >> 1];
      k.style = k.dash <= 3 * scale ? 'dotted' : 'dashed';
    } else k.style = 'solid';
  }
}

// True when two lines already look different in black and white: one solid
// and one broken, or dashes of clearly different lengths.
export function stylesDiffer(A, B) {
  if (!A.style || !B.style) return false;
  if ((A.style === 'solid') !== (B.style === 'solid')) return true;
  if (A.style === 'solid') return false;
  return Math.max(A.dash, B.dash) / Math.min(A.dash, B.dash) >= 1.8;
}

// JPEG compression and scanning leave coloured fringes around lines, bars
// and black outlines. An "ink" whose pixels nearly all touch a different ink
// or a dark mark is such a fringe, not a colour on the page. Real lines and
// areas mostly touch the paper or themselves.
function dropHalos(img, inks, binInk) {
  if (!inks.length) return { inks, binInk };
  const { width: w, height: h, data } = img;
  const labels = labelPixels(img, binInk);
  const near = new Float64Array(inks.length), tot = new Float64Array(inks.length);
  const offs = [[2, 0], [-2, 0], [0, 2], [0, -2], [1, 1], [-1, -1], [1, -1], [-1, 1], [1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const p = y * w + x, k = labels[p];
      if (k < 0) continue;
      tot[k]++;
      for (const [dx, dy] of offs) {
        const q = p + dy * w + dx, l = labels[q], i = q * 4;
        if (l >= 0 && l !== k) { near[k]++; break; }
        if (l < 0) {
          // A dark, near-neutral mark: black text, outlines, axes.
          const r = data[i], g = data[i + 1], b = data[i + 2];
          if (0.299 * r + 0.587 * g + 0.114 * b < 120 && Math.max(r, g, b) - Math.min(r, g, b) < 40) { near[k]++; break; }
        }
      }
    }
  }
  const biggest = Math.max(...inks.map((k) => k.count));
  // Greys that mostly touch black are the soft edges of black text and
  // lines, however many of them there are.
  const drop = new Set(inks.filter((k) => tot[k.id] && near[k.id] / tot[k.id] > 0.5 && (k.neutral || k.count < 0.5 * biggest)).map((k) => k.id));
  return removeInks(inks, binInk, drop);
}

// Rough shape of each ink: mean stroke thickness (2 x area / boundary). Thin
// means lines and outlines, thick means filled areas.
export function inkShapes(labels, w, h, nInks, scale = 2) {
  const area = new Float64Array(nInks), edge = new Float64Array(nInks);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x, k = labels[p];
      if (k < 0) continue;
      area[k]++;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || labels[p - 1] !== k || labels[p + 1] !== k || labels[p - w] !== k || labels[p + w] !== k) edge[k]++;
    }
  }
  return Array.from(area, (a, k) => {
    const thick = (2 * a) / Math.max(1, edge[k]);
    return { thickness: thick / scale, shape: thick <= 3.2 * scale ? 'line' : 'area' };
  });
}

export function labelPixels(img, binInk) {
  const { width: w, height: h, data } = img;
  const N = w * h;
  const labels = new Int16Array(N);
  const nb = binInk.neutralBin;
  const rules = binInk.ruleMask && binInk.ruleMask.length === N ? binInk.ruleMask : null;
  const dark = (q) => {
    const j = q * 4, r = data[j], g = data[j + 1], b = data[j + 2];
    return 0.299 * r + 0.587 * g + 0.114 * b < 120 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
  };
  for (let p = 0, i = 0; p < N; p++, i += 4) {
    if (data[i + 3] < 128) { labels[p] = -1; continue; }
    const k = binOf(data[i], data[i + 1], data[i + 2]);
    let l = binInk[k];
    if (rules && rules[p]) l = -1;
    if (l >= 0 && nb && nb[k]) {
      // A grey pixel touching black is the soft edge of text or a black line.
      const x = p % w, y = (p / w) | 0;
      for (let dy = -1; dy <= 1 && l >= 0; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h && dark(ny * w + nx)) { l = -1; break; }
        }
      }
    }
    labels[p] = l;
  }
  return labels;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

export const SENSITIVITY = {
  // Provisional thresholds, adjustable in the app. CIEDE2000 for colour pairs
  // under simulated colour-vision deficiency; lightness difference (L*) for
  // black-and-white copies.
  strict: { cvdFail: 10, cvdWarn: 16, greyFail: 12, greyWarn: 18, paperFail: 10, paperWarn: 16 },
  normal: { cvdFail: 7, cvdWarn: 12, greyFail: 9, greyWarn: 14, paperFail: 8, paperWarn: 13 },
  lenient: { cvdFail: 5, cvdWarn: 9, greyFail: 6, greyWarn: 10, paperFail: 6, paperWarn: 10 },
};

export function checkInks(inks, level = 'normal') {
  const t = SENSITIVITY[level] || SENSITIVITY.normal;
  const issues = [];
  for (let i = 0; i < inks.length; i++) {
    for (let j = i + 1; j < inks.length; j++) {
      const A = inks[i], B = inks[j];
      // Two grey series look the same in colour and on paper: nothing new.
      if (A.neutral && B.neutral) continue;
      // A solid line next to a dashed or dotted one already differs on paper.
      if (stylesDiffer(A, B)) continue;
      const original = deltaE2000(A.lab, B.lab);
      // Colour-vision deficiency: worst of the three simulations.
      let worst = { kind: null, value: Infinity };
      const kinds = [];
      for (const kind of CVD_KINDS) {
        const v = deltaE2000(rgbToLab(simulate(A.rgb, kind)), rgbToLab(simulate(B.rgb, kind)));
        if (v < t.cvdWarn) kinds.push({ kind, value: v });
        if (v < worst.value) worst = { kind, value: v };
      }
      if (worst.value < t.cvdWarn) {
        issues.push({
          type: 'cvd', a: i, b: j, kind: worst.kind, value: worst.value, original,
          kinds: kinds.sort((x, y) => x.value - y.value),
          level: worst.value < t.cvdFail ? 'fail' : 'warn',
        });
      }
      const grey = worstGreyDelta(A.rgb, B.rgb);
      if (grey.delta < t.greyWarn) {
        issues.push({
          type: 'grey', a: i, b: j, value: grey.delta, mode: grey.mode, original,
          level: grey.delta < t.greyFail ? 'fail' : 'warn',
        });
      }
    }
    // Light inks that almost vanish on white paper in a B/W copy.
    const paper = worstGreyDelta(inks[i].rgb, [255, 255, 255]);
    if (paper.delta < t.paperWarn) {
      issues.push({ type: 'paper', a: i, value: paper.delta, mode: paper.mode, level: paper.delta < t.paperFail ? 'fail' : 'warn' });
    }
  }
  const order = { fail: 0, warn: 1 };
  issues.sort((x, y) => order[x.level] - order[y.level] || x.value - y.value);
  return issues;
}

// Pick the fewest inks to pattern so that every failing pair has at least one
// patterned member (minimum vertex cover; exhaustive for small sets). Ties go
// to the plan that changes fewer pixels. Inks that conflict with each other
// get different patterns.
export function planFix(inks, issues, { includeWarnings = false } = {}) {
  const edges = [];
  for (const is of issues) {
    if (is.b === undefined) continue;
    if (is.level === 'fail' || includeWarnings) edges.push([is.a, is.b]);
  }
  const nodes = [...new Set(edges.flat())];
  let chosen = [];
  if (nodes.length && nodes.length <= 16) {
    let best = null;
    const n = nodes.length;
    for (let mask = 1; mask < 1 << n; mask++) {
      const set = new Set(nodes.filter((_, i) => mask & (1 << i)));
      if (!edges.every(([a, b]) => set.has(a) || set.has(b))) continue;
      const size = set.size;
      // Prefer patterning colours over grey series, then fewer pixels.
      const weight = [...set].reduce((s, i) => s + inks[i].count + (inks[i].neutral ? 1e9 : 0), 0);
      if (!best || size < best.size || (size === best.size && weight < best.weight)) best = { size, weight, set };
    }
    chosen = [...best.set];
  } else if (nodes.length) {
    const left = edges.slice();
    while (left.length) {
      const deg = new Map();
      for (const [a, b] of left) { deg.set(a, (deg.get(a) || 0) + 1); deg.set(b, (deg.get(b) || 0) + 1); }
      const pick = [...deg.entries()].sort((x, y) => y[1] - x[1])[0][0];
      chosen.push(pick);
      for (let i = left.length - 1; i >= 0; i--) if (left[i].includes(pick)) left.splice(i, 1);
    }
  }
  // Light inks that vanish on white paper in a B/W copy: white gaps would not
  // show, so these get the pattern drawn in a darker shade of the same hue.
  const paint = new Map();
  for (const is of issues) {
    if (is.type !== 'paper' || !(is.level === 'fail' || includeWarnings)) continue;
    const [r, g, b] = inks[is.a].rgb;
    paint.set(is.a, [r, g, b].map((v) => Math.round(v * 0.45)));
    if (!chosen.includes(is.a)) chosen.push(is.a);
  }
  // Light inks keep their dark gaps too: white gaps would make a pale line
  // even fainter on paper.
  for (const c of chosen) {
    if (paint.has(c)) continue;
    if (worstGreyDelta(inks[c].rgb, [255, 255, 255]).delta < 25) paint.set(c, inks[c].rgb.map((v) => Math.round(v * 0.45)));
  }
  // A different pattern for each patterned ink while there are enough of
  // them; beyond that, inks that conflict with each other still differ.
  const patternOf = new Map();
  const conflict = (a, b) => edges.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  chosen.sort((a, b) => inks[b].count - inks[a].count);
  chosen.forEach((c, idx) => {
    if (chosen.length <= PATTERNS.length) { patternOf.set(c, idx); return; }
    const used = new Set(chosen.filter((o) => patternOf.has(o) && conflict(o, c)).map((o) => patternOf.get(o)));
    let p = 0;
    while (used.has(p)) p++;
    patternOf.set(c, p % PATTERNS.length);
  });
  return { patterned: chosen, patternOf, paint, edges };
}

// ---------------------------------------------------------------------------
// Patterns
// ---------------------------------------------------------------------------

// Units are PDF points (1/72 in); multiplied by the render scale.
export const PATTERNS = [
  { id: 'dash', line: [6, 3.5], area: 'diag', names: { en: ['dashed', 'striped'], es: ['de trazos', 'con rayas'], ca: ['de traços', 'amb ratlles'] } },
  { id: 'dot', line: [1.6, 2.8], area: 'antidiag', names: { en: ['dotted', 'with reverse stripes'], es: ['de puntos', 'con rayas inversas'], ca: ['de punts', 'amb ratlles inverses'] } },
  { id: 'dashdot', line: [6, 2.2, 1.6, 2.2], area: 'cross', names: { en: ['dash-dot', 'cross-hatched'], es: ['de trazo y punto', 'con cuadrícula'], ca: ['de traç i punt', 'amb quadrícula'] } },
  { id: 'long', line: [11, 3], area: 'horizontal', names: { en: ['long-dashed', 'with horizontal stripes'], es: ['de trazos largos', 'con rayas horizontales'], ca: ['de traços llargs', 'amb ratlles horitzontals'] } },
];

function components(labels, w, h, target, exclude) {
  const N = w * h;
  const seen = new Uint8Array(N);
  const comps = [];
  const queue = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (seen[s] || labels[s] !== target || (exclude && exclude[s])) continue;
    let head = 0, tail = 0;
    queue[tail++] = s; seen[s] = 1;
    const pix = [];
    let minx = w, miny = h, maxx = 0, maxy = 0, perim = 0;
    while (head < tail) {
      const p = queue[head++];
      pix.push(p);
      const x = p % w, y = (p / w) | 0;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      let edge = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) { if (!dx || !dy) edge = true; continue; }
          const q = ny * w + nx;
          const inside = labels[q] === target && !(exclude && exclude[q]);
          if (!inside) { if (!dx || !dy) edge = true; continue; }
          if (!seen[q]) { seen[q] = 1; queue[tail++] = q; }
        }
      }
      if (edge) perim++;
    }
    comps.push({ pix, minx, miny, maxx, maxy, area: pix.length, perim });
  }
  return comps;
}

function geodesic(comp, w, start) {
  const set = new Map(comp.pix.map((p, i) => [p, i]));
  const dist = new Float32Array(comp.pix.length).fill(-1);
  const queue = [start];
  dist[set.get(start)] = 0;
  let last = start;
  for (let head = 0; head < queue.length; head++) {
    const p = queue[head];
    last = p;
    const d = dist[set.get(p)];
    const x = p % w, y = (p / w) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const q = (y + dy) * w + (x + dx);
        const qi = set.get(q);
        if (qi === undefined || dist[qi] >= 0 || x + dx < 0 || x + dx >= w) continue;
        dist[qi] = d + 1;
        queue.push(q);
      }
    }
  }
  return { dist, last, index: set };
}

function interiorDistance(comp, w) {
  // Chebyshev distance from the component boundary, by BFS from edge pixels.
  const set = new Map(comp.pix.map((p, i) => [p, i]));
  const dist = new Int32Array(comp.pix.length).fill(-1);
  const queue = [];
  comp.pix.forEach((p, i) => {
    const x = p % w, y = (p / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!set.has((y + dy) * w + (x + dx))) { dist[i] = 0; queue.push(p); return; }
    }
  });
  for (let head = 0; head < queue.length; head++) {
    const p = queue[head];
    const d = dist[set.get(p)];
    const x = p % w, y = (p / w) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const qi = set.get((y + dy) * w + (x + dx));
        if (qi === undefined || dist[qi] >= 0) continue;
        dist[qi] = d + 1;
        queue.push((y + dy) * w + (x + dx));
      }
    }
  }
  return { dist, index: set };
}

const inArea = (kind, x, y, period, gap) => {
  const m = (v) => ((v % period) + period) % period;
  switch (kind) {
    case 'diag': return m(x + y) < gap;
    case 'antidiag': return m(x - y) < gap;
    case 'cross': return m(x + y) < gap * 0.8 || m(x - y) < gap * 0.8;
    default: return m(y) < gap;
  }
};

// Build a transparent overlay that paints paper-coloured gaps over the chosen
// inks: dashes that follow each line, hatching on filled areas, hollow centres
// on small markers. Pixels in `exclude` (text) are never touched.
export function buildOverlay(img, binInk, plan, { scale = 2, exclude = null, paper = [255, 255, 255] } = {}) {
  const { width: w, height: h } = img;
  const labels = labelPixels(img, binInk);
  const overlay = new Uint8ClampedArray(w * h * 4);
  let changed = 0;
  const stats = [];
  let colour = paper;
  const erase = (p) => {
    const i = p * 4;
    if (overlay[i + 3]) return;
    overlay[i] = colour[0]; overlay[i + 1] = colour[1]; overlay[i + 2] = colour[2]; overlay[i + 3] = 255;
    changed++;
  };
  for (const inkId of plan.patterned) {
    const pat = PATTERNS[plan.patternOf.get(inkId)];
    colour = (plan.paint && plan.paint.get(inkId)) || paper;
    const comps = components(labels, w, h, inkId, exclude);
    const s = { ink: inkId, pattern: pat.id, lines: 0, areas: 0, markers: 0 };
    for (const c of comps) {
      if (c.area < 10 * scale) continue;
      const thick = (2 * c.area) / Math.max(1, c.perim);
      const bw = c.maxx - c.minx + 1, bh = c.maxy - c.miny + 1;
      const span = Math.max(bw, bh);
      if (span <= 40 * scale && Math.min(bw, bh) >= 4 * thick && span >= 12 * scale) {
        // Lettering drawn in the ink's colour (labels in an image): short,
        // thin strokes with no filled blob in them. Left alone so it stays
        // readable; a legend swatch with a marker has a blob and is patterned.
        const { dist } = interiorDistance(c, w);
        let deep = 0;
        for (const v of dist) if (v > deep) deep = v;
        if (deep <= 1.2 * scale + 1) { s.skipped = (s.skipped || 0) + 1; continue; }
      }
      if (span < 12 * scale) {
        // Small piece. A filled, roundish blob is a data marker or a legend
        // swatch: hollow it out. Anything else this small is a letter, a tick
        // or a dash, and is left alone so labels stay readable.
        const fill = c.area / (bw * bh), aspect = Math.max(bw, bh) / Math.min(bw, bh);
        const { dist } = interiorDistance(c, w);
        const rim = Math.max(1, Math.round(0.9 * scale));
        let deep = 0;
        for (const v of dist) if (v > deep) deep = v;
        if (fill >= 0.45 && aspect <= 1.6 && deep > rim) {
          c.pix.forEach((p, i) => { if (dist[i] >= rim) erase(p); });
          s.markers++;
        } else s.skipped = (s.skipped || 0) + 1;
      } else if (thick <= 3.2 * scale) {
        // Line: dashes along the stroke, whatever its direction.
        const first = geodesic(c, w, c.pix[0]);
        const { dist } = geodesic(c, w, first.last);
        const seq = pat.line.map((v) => v * scale);
        const period = seq.reduce((a, b) => a + b, 0);
        c.pix.forEach((p, i) => {
          let pos = dist[i] % period;
          let on = true;
          for (const segLen of seq) {
            if (pos < segLen) break;
            pos -= segLen;
            on = !on;
          }
          if (!on) erase(p);
        });
        s.lines++;
      } else {
        const period = 5.5 * scale, gap = 1.8 * scale;
        for (const p of c.pix) if (inArea(pat.area, p % w, (p / w) | 0, period, gap)) erase(p);
        s.areas++;
      }
    }
    stats.push(s);
  }
  return { overlay, changed, stats };
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export function composite(img, overlay) {
  const out = new Uint8ClampedArray(img.data);
  if (overlay) for (let i = 0; i < out.length; i += 4) if (overlay[i + 3]) { out[i] = overlay[i]; out[i + 1] = overlay[i + 1]; out[i + 2] = overlay[i + 2]; }
  return { width: img.width, height: img.height, data: out };
}

export function simulateImage(img, kind) {
  const m = MACHADO[kind];
  const d = img.data, out = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) {
    const R = LIN[d[i]], G = LIN[d[i + 1]], B = LIN[d[i + 2]];
    out[i] = encode(m[0][0] * R + m[0][1] * G + m[0][2] * B);
    out[i + 1] = encode(m[1][0] * R + m[1][1] * G + m[1][2] * B);
    out[i + 2] = encode(m[2][0] * R + m[2][1] * G + m[2][2] * B);
    out[i + 3] = d[i + 3];
  }
  return { width: img.width, height: img.height, data: out };
}

export function greyImage(img, mode = 'luma601') {
  const f = GREY_MODES[mode];
  const d = img.data, out = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) {
    const v = f(d[i], d[i + 1], d[i + 2]);
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = d[i + 3];
  }
  return { width: img.width, height: img.height, data: out };
}

// Highlight: keep pixels of the given inks (by their original label), fade
// everything else. Works on any view, since labels come from the original.
export function fadeExcept(img, labels, inkIds) {
  const want = new Set(inkIds);
  const d = img.data, out = new Uint8ClampedArray(d.length);
  for (let p = 0, i = 0; i < d.length; p++, i += 4) {
    if (want.has(labels[p])) { out[i] = d[i]; out[i + 1] = d[i + 1]; out[i + 2] = d[i + 2]; }
    else { out[i] = 255 - (255 - d[i]) * 0.16; out[i + 1] = 255 - (255 - d[i + 1]) * 0.16; out[i + 2] = 255 - (255 - d[i + 2]) * 0.16; }
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

// Re-check after the fix: a pair counts as resolved when one of its inks now
// carries a pattern (the pair differs by texture even if the colours match).
export function resolvedBy(issue, plan) {
  if (!plan) return null;
  const has = (i) => plan.patternOf.has(i);
  if (issue.type === 'paper') return plan.paint && plan.paint.has(issue.a) ? issue.a : null;
  if (has(issue.a) || has(issue.b)) return has(issue.a) ? issue.a : issue.b;
  return null;
}

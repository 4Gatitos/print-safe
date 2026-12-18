import * as pdfjsLib from '../vendor/pdf.min.mjs';
import { PDFDocument } from '../vendor/pdf-lib.esm.min.js';
import * as core from './core.js';
import { findColourText, cueFor, rewriteLine } from './text.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;

const $ = (id) => document.getElementById(id);
const RENDER_SCALE = 2; // 144 dpi
const MAX_IMAGE_SIDE = 2400;
const MAX_PAGE_SIDE = 2600; // large pages (posters) render smaller so they fit in memory
const MAX_PAGES = 40;
const VENDOR = new URL('../vendor/', import.meta.url).href;

const state = {
  name: '', kind: null, bytes: null, pdf: null, bitmap: null, pageCount: 1, pageIndex: 0,
  page: null, view: 'original', after: false, cvd: 'deutan', greyMode: 'luma601',
  sens: 'normal', includeWarn: false, fixed: false, highlight: null, selected: null,
  compare: false, split: 0.5, keys: true,
};

const CVD_LABEL = {
  deutan: 'deuteranopia (green-blindness, the strongest form of the most common type)',
  protan: 'protanopia (red-blindness)',
  tritan: 'tritanopia (blue-blindness, rare)',
};
const CVD_SHORT = { deutan: 'deuteranopia', protan: 'protanopia', tritan: 'tritanopia' };
const GREY_LABEL = {
  luma601: 'the luma conversion most “print in greyscale” settings use',
  luminance: 'a lightness-based conversion some copiers use',
};

// ---------------------------------------------------------------------------
// Loading and analysis
// ---------------------------------------------------------------------------

const isPdfBytes = (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;

async function openFile(file) {
  if (working) { announce('Still working on the current file.'); return; }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (working) { announce('Still working on the current file.'); return; }
  const kind = file.type === 'application/pdf' || /\.pdf$/i.test(file.name) || isPdfBytes(bytes) ? 'pdf'
    : file.type.startsWith('image/') || IMAGE_EXT.test(file.name) ? 'image' : 'unsupported';
  if (kind === 'unsupported') { failOpen(kind, null, file.name); return; }
  await openBytes(file.name, bytes, kind, file.type);
}

// Every load gets a number; results from an older load are dropped.
let job = 0;

async function openBytes(name, bytes, kind, type = '') {
  if (working) return;
  const my = ++job;
  releaseFile();
  $('open-error').hidden = true;
  Object.assign(state, {
    name, kind, bytes, pdf: null, bitmap: null, page: null, pageCount: 1, pageIndex: 0,
    fixed: false, after: false, compare: false, highlight: null, selected: null, view: 'original',
  });
  showWork(name);
  busy('Reading the file…');
  try {
    if (kind === 'pdf') {
      const task = pdfjsLib.getDocument({
        data: bytes.slice(0), isEvalSupported: false,
        wasmUrl: VENDOR + 'wasm/', standardFontDataUrl: VENDOR + 'standard_fonts/', iccUrl: VENDOR + 'iccs/',
      });
      state.task = task;
      const pdf = await task.promise;
      if (my !== job) { task.destroy(); return; }
      state.pdf = pdf;
      state.pageCount = pdf.numPages;
    } else {
      const bm = await createImageBitmap(new Blob([bytes], { type: type || 'image/png' }));
      if (my !== job) { bm.close(); return; }
      state.bitmap = bm;
    }
    await loadPage(0, my);
    if (my === job) $('file-name').focus();
  } catch (err) {
    if (my !== job) return;
    console.error(err);
    idle();
    failOpen(kind, err, name);
  }
}

function releaseFile() {
  if (state.task) state.task.destroy().catch(() => {});
  state.task = null;
  if (state.bitmap && state.bitmap.close) state.bitmap.close();
  state.pdf = null;
  state.bitmap = null;
  state.page = null;
  shown = { p: null, key: '', fixed: null, before: null, after: null };
}

function failOpen(kind, err, name) {
  releaseFile();
  showStart();
  const box = $('open-error');
  box.textContent = err && err.name === 'PasswordException'
    ? `“${name}” is protected with a password. Open it, save a copy without the password (for example with Print → Save as PDF), and try again.`
    : kind === 'pdf' ? `“${name}” could not be opened. The file may be damaged: try saving it again as a PDF.`
    : kind === 'unsupported' ? `Print-Safe opens PDF, PNG, JPG and WebP files, and “${name}” is not one of them. Save or export it as a PDF first.`
    : `“${name}” could not be opened as an image. Try saving it as a PNG or JPG.`;
  box.hidden = false;
}

async function renderPage(i) {
  if (state.kind !== 'pdf') {
    const bm = state.bitmap;
    const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(bm.width, bm.height));
    const w = Math.round(bm.width * k), h = Math.round(bm.height * k);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bm, 0, 0, w, h);
    const id = ctx.getImageData(0, 0, w, h);
    // Treat the image as if it filled the long side of an A4 page.
    return { index: 0, img: { width: w, height: h, data: id.data }, scale: Math.max(1, Math.max(w, h) / 842), exclude: null, lines: [], rotate: 0 };
  }
  const page = await state.pdf.getPage(i + 1);
  const unit = page.getViewport({ scale: 1 });
  const scale = Math.min(RENDER_SCALE, MAX_PAGE_SIDE / Math.max(unit.width, unit.height));
  const viewport = page.getViewport({ scale });
  const w = Math.ceil(viewport.width), h = Math.ceil(viewport.height);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  await page.render({ canvasContext: ctx, viewport }).promise;
  const id = ctx.getImageData(0, 0, w, h);

  // Text: lines for the wording check, boxes so the fix never touches text.
  const tc = await page.getTextContent();
  const exclude = new Uint8Array(w * h);
  const lines = [];
  let cur = '', lastY = null, lastSize = 0;
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    const [a, b, c, d, e, f] = it.transform;
    const size = Math.hypot(c, d) || Math.hypot(a, b) || 1;
    if (lastY !== null && Math.abs(f - lastY) > Math.max(size, lastSize) * 0.6 && cur.trim()) { lines.push(cur); cur = ''; }
    cur += it.str;
    lastY = f; lastSize = size;
    if (it.hasEOL) { lines.push(cur); cur = ''; lastY = null; }
    if (!it.str.trim()) continue;
    const ul = Math.hypot(a, b) || 1;
    const ux = a / ul, uy = b / ul, vx = c / size, vy = d / size;
    const corners = [];
    for (const s of [0, it.width]) for (const t of [-0.3 * size, 1.05 * size]) {
      corners.push(viewport.convertToViewportPoint(e + ux * s + vx * t, f + uy * s + vy * t));
    }
    const xs = corners.map((q) => q[0]), ys = corners.map((q) => q[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2), x1 = Math.min(w - 1, Math.ceil(Math.max(...xs)) + 2);
    const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2), y1 = Math.min(h - 1, Math.ceil(Math.max(...ys)) + 2);
    for (let y = y0; y <= y1; y++) exclude.fill(1, y * w + x0, y * w + x1 + 1);
  }
  if (cur.trim()) lines.push(cur);
  page.cleanup();
  // page.view is the visible box in PDF units (crop box limited to the media
  // box, corners in order): the export puts the fix layer exactly there.
  return { index: i, img: { width: w, height: h, data: id.data }, scale, exclude, lines, rotate: page.rotate || 0, view: page.view.slice() };
}

function analyse(p) {
  const { inks, binInk, shaded } = core.findInks(p.img, { scale: p.scale });
  p.inks = inks;
  p.binInk = binInk;
  p.shaded = shaded || [];
  p.labels = core.labelPixels(p.img, binInk);
  p.shapes = core.inkShapes(p.labels, p.img.width, p.img.height, inks.length, p.scale);
  p.behind = behindText(p);
  p.names = displayNames(inks);
  p.text = findColourText(p.lines);
  evaluate(p);
  return p;
}

// Filled boxes with text on them (a "key facts" box, a table header). A pale
// one vanishing on a copy does no harm, and patterns would make the text on
// it harder to read, so these are reported but never patterned.
function behindText(p) {
  const behind = new Set();
  if (!p.exclude) return behind;
  const n = p.inks.length, under = new Float64Array(n), total = new Float64Array(n);
  const L = p.labels, X = p.exclude;
  for (let i = 0; i < L.length; i++) {
    const k = L[i];
    if (k < 0) continue;
    total[k]++;
    if (X[i]) under[k]++;
  }
  for (let k = 0; k < n; k++) if (p.shapes[k].shape === 'area' && total[k] && under[k] / total[k] >= BEHIND_TEXT) behind.add(k);
  return behind;
}
const BEHIND_TEXT = 0.12;

function evaluate(p) {
  const all = core.checkInks(p.inks, state.sens);
  // A pale box behind text that fades on a copy is not a problem, and two
  // such boxes turning the same grey rarely carry meaning.
  p.issues = all.filter((is) => !(p.behind.has(is.a) && (is.type === 'paper' || p.behind.has(is.b))));
  p.issues.forEach((is, n) => {
    is.id = n;
    is.behind = p.behind.has(is.a) || (is.b !== undefined && p.behind.has(is.b));
  });
  p.plan = core.planFix(p.inks, p.issues.filter((is) => !is.behind), { includeWarnings: state.includeWarn });
  p.overlay = null;
  p.fixedImg = null;
  p.touched = null;
  if (state.fixed) buildFix(p);
}

function buildFix(p) {
  const r = core.buildOverlay(p.img, p.binInk, p.plan, { scale: p.scale, exclude: p.exclude });
  p.overlay = r.overlay;
  p.changed = r.changed;
  p.stats = r.stats;
  // Only inks whose lines, areas or markers really changed count as fixed
  // (an ink used only for text or tiny marks is left alone).
  p.touched = new Set(r.stats.filter((st) => st.lines + st.areas + st.markers > 0).map((st) => st.ink));
  p.fixedImg = core.composite(p.img, r.overlay);
}

function fixedBy(p, is) {
  if (!state.fixed || !p.touched) return null;
  const k = core.resolvedBy(is, p.plan);
  if (k !== null && p.touched.has(k)) return k;
  if (is.b !== undefined) for (const j of [is.a, is.b]) if (p.plan.patternOf.has(j) && p.touched.has(j)) return j;
  return null;
}

function displayNames(inks) {
  const seen = {};
  return inks.map((k) => {
    seen[k.name] = (seen[k.name] || 0) + 1;
    return seen[k.name] > 1 ? `${k.name} ${seen[k.name]}` : k.name;
  });
}

async function preparePage(i) {
  const p = await renderPage(i);
  await nextFrame();
  return analyse(p);
}

async function loadPage(i, my) {
  busy(state.pageCount > 1 ? `Checking page ${i + 1} of ${state.pageCount}…` : 'Checking colours…');
  const p = await preparePage(i);
  if (my !== job) return false;
  state.page = p;
  state.pageIndex = i;
  state.highlight = null;
  state.selected = null;
  if (!state.fixed) { state.after = false; state.compare = false; }
  renderAll();
  idle();
  announce(summaryText().big);
  return true;
}

async function goToPage(i) {
  if (working || !state.pdf || i < 0 || i >= Math.min(state.pageCount, MAX_PAGES)) return;
  const my = ++job;
  try {
    await loadPage(i, my);
  } catch (err) {
    if (my !== job) return;
    console.error(err);
    idle();
    showError(`Page ${i + 1} could not be read. It may be damaged; page ${state.pageIndex + 1} is still shown.`);
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderAll() {
  renderPager();
  renderReport();
  renderView();
}

function renderPager() {
  const many = state.kind === 'pdf' && state.pageCount > 1;
  $('pager').hidden = !many;
  if (!many) return;
  $('page-label').textContent = `Page ${state.pageIndex + 1} of ${state.pageCount}` +
    (state.pageCount > MAX_PAGES ? ` (the first ${MAX_PAGES} are checked)` : '');
  $('prev').disabled = state.pageIndex === 0;
  $('next').disabled = state.pageIndex >= Math.min(state.pageCount, MAX_PAGES) - 1;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmt = (v) => { const f = Math.floor(v * 10) / 10; return f >= 10 ? String(Math.floor(f)) : f.toFixed(1); };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function fixableIssues(p) {
  return p.issues.filter((is) => !is.behind && (is.level === 'fail' || state.includeWarn));
}

function summaryText() {
  const p = state.page;
  const n = p.inks.length;
  const fails = p.issues.filter((i) => i.level === 'fail');
  const warns = p.issues.filter((i) => i.level === 'warn');
  const graded = p.shaded.reduce((a, k) => a + k.share, 0) >= p.inks.reduce((a, k) => a + k.share, 0);
  if (p.shaded.length && (!n || (graded && !fails.length))) return { cls: '', big: 'Shaded or graded colour on this page', small: 'This looks like a colour scale, shading or a photo. Patterns cannot make that copy-safe: label the values on the figure, or use a scale that runs from light to dark.' };
  if (!n) return { cls: 'is-ok', big: 'No colours to check on this page', small: 'Everything is black, white or grey, so it will copy the same. Words are still checked below.' };
  if (!fails.length && !warns.length) {
    return { cls: 'is-ok', big: 'No colour problems found', small: `${plural(n, 'colour')} checked. They stay distinct on a black-and-white copy and for the three main types of colour blindness.` };
  }
  if (state.fixed && p.touched) {
    const k = p.touched.size;
    const todo = fixableIssues(p);
    const solved = todo.filter((is) => fixedBy(p, is) !== null).length;
    const left = p.issues.filter((is) => (is.level === 'fail' || state.includeWarn) && fixedBy(p, is) === null).length;
    const share = (p.changed / (p.img.width * p.img.height)) * 100;
    const pct = share < 0.1 ? 'Less than 0.1' : share.toFixed(1);
    if (!k) {
      return { cls: '', big: 'Nothing here could be patterned', small: 'These colours are only used for text, small marks or boxes behind text, which Print-Safe leaves alone so everything stays readable. Change one of the colours, or name things another way as well.' };
    }
    return {
      cls: left ? '' : 'is-ok',
      big: n === k ? `Fixed by patterning ${plural(k, 'colour')}` : `Fixed by patterning ${k} of ${n} colours`,
      small: `${plural(solved, 'problem')} solved${left ? `, ${left} left for you (see below)` : ''}. ${pct}% of the page changed; your colours, text and everything else are untouched.`,
    };
  }
  const grey = fails.filter((i) => i.type === 'grey').length;
  const cvd = fails.filter((i) => i.type === 'cvd').length;
  const paper = fails.filter((i) => i.type === 'paper').length;
  const parts = [];
  if (grey) parts.push(`${grey} pair${grey > 1 ? 's merge' : ' merges'} on a black-and-white copy`);
  if (cvd) parts.push(`${cvd} pair${cvd > 1 ? 's look' : ' looks'} alike to colour-blind students`);
  if (paper) parts.push(`${paper} colour${paper > 1 ? 's' : ''} almost vanish${paper > 1 ? '' : 'es'} on paper`);
  if (!fails.length) {
    return { cls: '', big: `${plural(warns.length, 'borderline finding')}`, small: `${plural(n, 'colour')} found. Nothing fails, but some colours are close.${state.includeWarn ? '' : ' You can fix borderline findings too in Settings.'}` };
  }
  return { cls: 'is-fail', big: `${plural(fails.length, 'problem')} on this page`, small: `${plural(n, 'colour')} found: ${parts.join('; ')}.` };
}

function renderReport() {
  const p = state.page;
  const s = summaryText();
  const sum = $('summary');
  sum.className = `summary ${s.cls}`;
  sum.innerHTML = `<p class="big">${esc(s.big)}</p><p>${esc(s.small)}</p>`;

  const canFix = p.plan.patterned.length > 0;
  $('fix').hidden = state.fixed && canFix;
  $('fix').disabled = !canFix;
  $('undo').hidden = !state.fixed;
  // The PDF export fixes every page, so it stays available on pages with
  // nothing to fix once the fix is on.
  $('export').hidden = !(state.fixed && (state.kind === 'pdf' || (p.touched && p.touched.size)));
  $('dl-png').hidden = !(p.touched && p.touched.size);
  const many = state.kind === 'pdf' && state.pageCount > 1;
  $('export-note').textContent = state.kind === 'pdf'
    ? `The patterns are added as a layer on top of your PDF${many ? ', on every page that needs them' : ''}. Text stays selectable and your colours stay the same.` +
      (state.pageCount > MAX_PAGES ? ` Only the first ${MAX_PAGES} pages are checked; the rest are copied unchanged.` : '')
    : 'Download the fixed image, or a PDF of it ready to print.';

  // Colour issues
  const list = $('issues');
  const keep = document.activeElement && document.activeElement.closest && document.activeElement.closest('#issues .issue');
  const keepId = keep ? keep.dataset.id : null;
  list.innerHTML = '';
  if (!p.issues.length) {
    list.innerHTML = `<li><p class="empty">${p.inks.length ? 'Every pair of colours passed.' : p.shaded.length ? 'Only shaded or graded colour found.' : 'No colours found.'}</p></li>`;
  }
  for (const is of p.issues) list.appendChild(issueCard(p, is));
  if (keepId !== null) { const b = list.querySelector(`[data-id="${keepId}"] .show`); if (b) b.focus(); }
  if (p.shaded.length && p.inks.length) {
    const li = document.createElement('li');
    const k = p.shaded.length;
    li.innerHTML = `<p class="empty">${k} more colour${k > 1 ? 's' : ''} ${k > 1 ? 'blend' : 'blends'} gradually into ${k > 1 ? 'their' : 'its'} neighbours (a colour scale, shading or a photo), so ${k > 1 ? 'they were' : 'it was'} left out. Patterns cannot fix graded colour; labels can.</p>`;
    list.appendChild(li);
  }

  // Text issues
  const tl = $('text-issues');
  tl.innerHTML = '';
  const hits = textHits(p);
  if (!hits.length) {
    const why = state.kind === 'pdf'
      ? (p.lines.length ? 'No sentence relies on colour alone.' : 'No text found on this page (it may be a scan).')
      : 'Wording is only checked in PDFs with real text.';
    tl.innerHTML = `<li><p class="empty">${why}</p></li>`;
  }
  for (const h of hits) tl.appendChild(textCard(p, h));
}

const AREA_EN = { diag: 'striped', antidiag: 'reverse-striped', cross: 'cross-hatched', horizontal: 'striped across' };

function issueCard(p, is) {
  const li = document.createElement('li');
  li.className = 'issue' + (state.selected === is.id ? ' selected' : '');
  li.dataset.id = String(is.id);
  const A = p.names[is.a], B = is.b !== undefined ? p.names[is.b] : null;
  const t = core.SENSITIVITY[state.sens];
  let title, body;
  if (is.type === 'cvd') {
    title = `${cap(A)} and ${B} look alike with colour blindness`;
    const others = is.kinds.slice(1).map((k) => CVD_SHORT[k.kind]);
    body = `With ${CVD_SHORT[is.kind]}, the difference drops from ${fmt(is.original)} to ${fmt(is.value)}. The check asks for at least ${t.cvdFail}${is.level === 'warn' ? `, and ${t.cvdWarn} to be comfortable` : ''}.` +
      (others.length ? ` Also close with ${others.join(' and ')}.` : '');
  } else if (is.type === 'grey') {
    title = `${cap(A)} and ${B} turn into the same grey`;
    body = `On a black-and-white copy their lightness differs by only ${fmt(is.value)} (out of 100), with ${GREY_LABEL[is.mode]}. The check asks for at least ${is.level === 'warn' ? t.greyWarn : t.greyFail}.`;
  } else {
    title = `${cap(A)} almost disappears on a black-and-white copy`;
    body = `It comes out only ${fmt(is.value)} points darker than the paper (out of 100). The check asks for at least ${is.level === 'warn' ? t.paperWarn : t.paperFail}.`;
  }
  if (is.behind) body += ' One of them fills a box with text on it, so Print-Safe does not pattern it: patterns would make the text harder to read. Change one of the colours, or name things another way as well.';
  const by = fixedBy(p, is);
  const badge = by !== null
    ? `<span class="badge ok">${ICON.ok}Fixed</span>`
    : is.level === 'fail' ? `<span class="badge fail">${ICON.fail}Fails</span>` : `<span class="badge warn">${ICON.warn}Borderline</span>`;
  const ids = is.b !== undefined ? [is.a, is.b] : [is.a];
  let foot;
  if (by !== null) {
    const pat = core.PATTERNS[p.plan.patternOf.get(by)];
    const line = p.shapes[by].shape !== 'area';
    const dark = p.plan.paint && p.plan.paint.has(by);
    const how = line ? `is now ${pat.names.en[0]}${dark ? ', with dark gaps' : ''}` : dark ? 'now has dark stripes' : `is now ${AREA_EN[pat.area]}`;
    foot = `<span class="metric">${esc(cap(p.names[by]))} ${how}</span>`;
  } else if (state.fixed && !is.behind && (is.level === 'fail' || state.includeWarn)) {
    foot = '<span class="metric">Not patterned: only text or small marks use it</span>';
  } else {
    foot = `<span class="metric">${is.type === 'cvd' ? 'CIEDE2000' : 'ΔL*'} ${fmt(is.value)}</span>`;
  }
  const on = state.selected === is.id;
  li.innerHTML = `
    <div class="issue-head">
      <span class="swatches" aria-hidden="true">${ids.map((k) => swatch(p, k)).join('')}</span>
      <h3 class="issue-title">${esc(title)}</h3>
      ${badge}
    </div>
    <p class="issue-body">${esc(body)}</p>
    <div class="issue-foot">${foot}<button type="button" class="ghost show" aria-pressed="${on}">Show where<span class="sr-only">: ${esc(title)}</span></button></div>`;
  li.querySelector('.show').addEventListener('click', () => toggleShow(is, ids));
  return li;
}

function toggleShow(is, ids) {
  if (state.selected === is.id) {
    state.selected = null;
    state.highlight = null;
  } else {
    state.selected = is.id;
    state.highlight = ids;
    if (is.type === 'cvd') { state.view = 'cvd'; state.cvd = is.kind; }
    else { state.view = 'grey'; state.greyMode = is.mode; }
  }
  renderReport();
  renderView();
}

// One card per sentence. Sentences that ask students to colour something in
// get their own card; references to colours that clash are grouped.
function textHits(p) {
  const groups = new Map();
  for (const h of p.text) {
    const cands = p.inks.map((k, i) => ({ k, i })).filter(({ k }) => k.name === h.colour).sort((a, b) => b.k.count - a.k.count);
    const ink = cands.length ? cands[0].i : null;
    const involved = ink === null ? [] : p.issues.filter((is) => is.a === ink || is.b === ink);
    const level = involved.some((is) => is.level === 'fail') ? 'fail' : involved.length ? 'warn' : null;
    if (h.kind === 'reference' && !level) continue;
    const key = h.kind + '|' + h.line;
    if (!groups.has(key)) groups.set(key, { line: h.line, lang: h.lang, kind: h.kind, hits: [], level: 'warn' });
    const g = groups.get(key);
    if (g.hits.some((x) => x.word === h.word)) continue;
    g.hits.push({ ...h, ink, involved });
    if (level === 'fail' || (h.kind === 'use' && involved.length)) g.level = 'fail';
  }
  return [...groups.values()];
}

const listJoin = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`);

function textCard(p, g) {
  const li = document.createElement('li');
  li.className = 'issue';
  let quote = esc(g.line);
  for (const h of g.hits) {
    const re = new RegExp(`(^|[^\\p{L}])(${h.word})(?![\\p{L}])`, 'giu');
    quote = quote.replace(re, (m, pre, w) => `${pre}<mark>${w}</mark>`);
  }
  const colours = [...new Set(g.hits.map((h) => h.colour))];
  let title, body, suggestion = '';
  if (g.kind === 'use') {
    title = `Asks students to colour in ${listJoin(colours)}`;
    body = 'A colour-blind student may not know which pencil that is. Name it another way too, or let students use a pattern instead.';
  } else {
    const shapes = g.hits.map((h) => p.shapes[h.ink].shape);
    const things = shapes.every((x) => x === 'area') ? (g.hits.length > 1 ? 'areas' : 'area') : (g.hits.length > 1 ? 'lines' : 'line');
    title = `Points to the ${colours.join(' and ')} ${things} by colour alone`;
    const clashes = g.hits.map((h) => {
      const other = [...new Set(h.involved.map((is) => p.names[is.a === h.ink ? is.b : is.a]).filter(Boolean))];
      return other.length ? `${h.colour} from ${listJoin(other)}` : null;
    }).filter(Boolean);
    body = clashes.length
      ? `Students who can’t tell ${clashes.join(', or ')} can’t answer this.`
      : `On a black-and-white copy, ${listJoin(colours)} is hard to see.`;
    if (state.fixed) {
      const drawn = { patterned: [...(p.touched || [])], patternOf: new Map([...p.plan.patternOf].filter(([k]) => p.touched && p.touched.has(k))) };
      // "(solid)" only helps next to a colour that now has a pattern.
      const useful = (h) => drawn.patternOf.has(h.ink) || h.involved.some((is) => [is.a, is.b].some((k) => k !== h.ink && drawn.patternOf.has(k)));
      const items = g.hits.filter(useful).map((h) => ({ word: h.word, cue: cueFor(h, h.ink, drawn, core.PATTERNS, p.shapes[h.ink].shape) })).filter((x) => x.cue);
      const segs = items.length ? rewriteLine(g.line, items) : null;
      if (segs) {
        suggestion = `<p class="suggest" lang="${g.lang}"><span class="sr-only" lang="en">Suggested wording: </span>${segs.map((x) => (x.added ? `<ins>${esc(x.text)}</ins>` : esc(x.text))).join('')}</p>`;
      }
    } else {
      body += ' Fix the colours first and Print-Safe will suggest wording that matches the patterns.';
    }
  }
  const badge = g.level === 'fail' ? `<span class="badge fail">${ICON.fail}Fails</span>` : `<span class="badge warn">${ICON.warn}Borderline</span>`;
  li.innerHTML = `
    <div class="issue-head"><h3 class="issue-title">${esc(title)}</h3>${badge}</div>
    <p class="quote" lang="${g.lang}">${quote}</p>
    <p class="issue-body">${esc(body)}</p>
    ${suggestion}
    ${suggestion ? `<div class="issue-foot"><span class="metric">Suggested wording</span><button type="button" class="ghost show copy">Copy<span class="sr-only"> the suggested wording: ${esc(g.line)}</span></button></div>` : ''}`;
  const copy = li.querySelector('.copy');
  if (copy) {
    copy.addEventListener('click', async () => {
      const sug = li.querySelector('.suggest').cloneNode(true);
      sug.querySelector('.sr-only').remove();
      const text = sug.textContent;
      try { await navigator.clipboard.writeText(text); copy.firstChild.textContent = 'Copied'; announce('Wording copied'); }
      catch { copy.firstChild.textContent = 'Copy failed'; }
    });
  }
  return li;
}

const ICON = {
  fail: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  warn: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.5v4.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="6" cy="9.4" r="1.1" fill="currentColor"/></svg>',
  ok: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.3l2.3 2.3L9.6 3.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

function swatch(p, k) {
  const ink = p.inks[k];
  const shape = p.shapes[k].shape;
  const patIdx = state.fixed && p.touched && p.touched.has(k) && p.plan.patternOf.has(k) ? p.plan.patternOf.get(k) : null;
  const gap = p.plan.paint && p.plan.paint.has(k) ? core.hex(p.plan.paint.get(k)) : '#ffffff';
  const c = ink.hex;
  if (shape === 'line') {
    const dash = patIdx === null ? '' : ` stroke-dasharray="${core.PATTERNS[patIdx].line.map((v) => (v * 1.3).toFixed(1)).join(' ')}"`;
    const back = patIdx !== null && gap !== '#ffffff' ? `<line x1="3" y1="11" x2="31" y2="11" stroke="${gap}" stroke-width="4"/>` : '';
    return `<svg viewBox="0 0 34 22">${back}<line x1="3" y1="11" x2="31" y2="11" stroke="${c}" stroke-width="4"${dash}/></svg>`;
  }
  if (patIdx === null) return `<svg viewBox="0 0 34 22"><rect x="3" y="3" width="28" height="16" fill="${c}"/></svg>`;
  const kind = core.PATTERNS[patIdx].area;
  const id = `sw-${k}-${patIdx}-${state.pageIndex}`;
  const stripe = (rot) => `<pattern id="${id}-${rot}" width="5.5" height="5.5" patternUnits="userSpaceOnUse" patternTransform="rotate(${rot})"><rect width="5.5" height="5.5" fill="${c}"/><rect width="1.8" height="5.5" fill="${gap}"/></pattern>`;
  let defs, fills;
  if (kind === 'diag') { defs = stripe(45); fills = [`${id}-45`]; }
  else if (kind === 'antidiag') { defs = stripe(-45); fills = [`${id}--45`]; }
  else if (kind === 'cross') { defs = stripe(45) + stripe(-45).replace(`fill="${c}"/>`, 'fill="none"/>'); fills = [`${id}-45`, `${id}--45`]; }
  else { defs = stripe(90); fills = [`${id}-90`]; }
  return `<svg viewBox="0 0 34 22"><defs>${defs}</defs>${fills.map((f) => `<rect x="3" y="3" width="28" height="16" fill="url(#${f})"/>`).join('')}</svg>`;
}

// The preview keeps the two images it last drew (before and after the fix,
// in the current view), so switching or dragging the divider is instant.
let shown = { p: null, key: '', fixed: null, before: null, after: null };

function viewImage(p, after) {
  const key = [state.view, state.cvd, state.greyMode, state.highlight ? state.highlight.join(',') : ''].join('|');
  if (shown.p !== p || shown.key !== key || shown.fixed !== p.fixedImg) shown = { p, key, fixed: p.fixedImg, before: null, after: null };
  const slot = after ? 'after' : 'before';
  if (!shown[slot]) {
    let out = after ? p.fixedImg : p.img;
    if (state.view === 'grey') out = core.greyImage(out, state.greyMode);
    else if (state.view === 'cvd') out = core.simulateImage(out, state.cvd);
    if (state.highlight) out = core.fadeExcept(out, p.labels, state.highlight);
    shown[slot] = new ImageData(out.data, out.width, out.height);
  }
  return shown[slot];
}

function paint() {
  const p = state.page;
  if (!p) return;
  const fixedReady = Boolean(state.fixed && p.fixedImg);
  const compare = state.compare && fixedReady;
  const first = viewImage(p, !compare && state.after && fixedReady);
  const canvas = $('view');
  if (canvas.width !== first.width || canvas.height !== first.height) {
    canvas.width = first.width;
    canvas.height = first.height;
  }
  const ctx = canvas.getContext('2d');
  ctx.putImageData(first, 0, 0);
  if (!compare) return;
  const w = first.width, h = first.height;
  const x = Math.round(w * state.split);
  if (x < w) ctx.putImageData(viewImage(p, true), 0, 0, x, 0, w - x, h);
  // Divider and handle.
  const lw = Math.max(2, Math.round(w / 450));
  const r = Math.max(12, Math.round(w / 60));
  // Keep the handle in the middle of the part of the page that is on screen.
  const box = canvas.getBoundingClientRect();
  let cy = Math.round(Math.min(h * 0.5, Math.max(h * 0.25, 420)));
  if (box.height > 0) {
    const top = Math.max(0, -box.top), bottom = Math.min(box.height, window.innerHeight - box.top);
    if (bottom - top > 2 * r * box.height / h) cy = Math.round(((top + bottom) / 2) * (h / box.height));
  }
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(x - lw / 2, 0, lw, h);
  ctx.beginPath();
  ctx.arc(x, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = Math.max(2, r / 7);
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x + dir * r * 0.62, cy);
    ctx.lineTo(x + dir * r * 0.18, cy - r * 0.36);
    ctx.lineTo(x + dir * r * 0.18, cy + r * 0.36);
    ctx.closePath();
    ctx.fill();
  }
}

function renderView() {
  const p = state.page;
  if (!p) return;
  const fixedReady = Boolean(state.fixed && p.fixedImg);
  if (!fixedReady) { state.after = false; state.compare = false; }
  paint();

  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === state.view));
  for (const b of document.querySelectorAll('[data-after]')) {
    const d = b.dataset.after;
    const on = d === '2' ? state.compare : !state.compare && (d === '1') === state.after;
    b.setAttribute('aria-pressed', String(on));
    if (d !== '0') b.disabled = !fixedReady;
  }
  $('cvd-wrap').hidden = state.view !== 'cvd';
  $('cvd').value = state.cvd;
  $('split-wrap').hidden = !state.compare;
  $('split').value = String(Math.round(state.split * 100));
  $('canvas-box').classList.toggle('comparing', state.compare);

  const when = state.compare ? 'before the fix on the left and after it on the right'
    : state.after ? 'after the fix' : (state.fixed ? 'before the fix' : 'as it is now');
  let cap;
  if (state.view === 'grey') cap = `Simulated black-and-white copy, ${when}, using ${GREY_LABEL[state.greyMode]}. Real copiers vary, so the check also tests a second conversion.`;
  else if (state.view === 'cvd') cap = `Simulated ${CVD_LABEL[state.cvd]}, ${when} (Machado, Oliveira and Fernandes, 2009). A simulation is an approximation of what most people with this type see.`;
  else cap = `Original colours, ${when}.`;
  if (state.compare) cap += ' Drag the divider, or use the slider above, to compare.';
  if (state.highlight) cap += ' Everything except the colours in the selected finding is faded.';
  $('caption').textContent = cap;
  const viewName = state.view === 'grey' ? 'black-and-white copy' : state.view === 'cvd' ? CVD_SHORT[state.cvd] + ' simulation' : 'original colours';
  $('view').setAttribute('aria-label', `Preview of ${state.name}, page ${state.pageIndex + 1}: ${viewName}, ${when}.`);
}

let splitFrame = 0;
function setSplit(v) {
  state.split = Math.min(1, Math.max(0, v));
  $('split').value = String(Math.round(state.split * 100));
  repaint();
}

function repaint() {
  if (!splitFrame) splitFrame = requestAnimationFrame(() => { splitFrame = 0; paint(); });
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function applyFix() {
  const p = state.page;
  if (working || !p || !p.plan.patterned.length) return;
  state.fixed = true;
  buildFix(p);
  state.after = true;
  state.compare = true;
  state.split = 0.5;
  renderAll();
  $('undo').focus();
  announce(summaryText().big + '. Showing before and after side by side.');
}

function undoFix() {
  if (working || !state.page) return;
  state.fixed = false;
  state.after = false;
  state.compare = false;
  const p = state.page;
  p.overlay = null;
  p.fixedImg = null;
  p.touched = null;
  renderAll();
  $('fix').focus();
  announce('Fix removed.');
}

async function overlayPng(p) {
  const c = document.createElement('canvas');
  c.width = p.img.width;
  c.height = p.img.height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.overlay), p.img.width, p.img.height), 0, 0);
  const r = unrotate(c, p.rotate);
  return new Uint8Array(await (await canvasBlob(r)).arrayBuffer());
}

function unrotate(canvas, rot) {
  rot = ((rot % 360) + 360) % 360;
  if (!rot) return canvas;
  const swap = rot % 180 !== 0;
  const c = document.createElement('canvas');
  c.width = swap ? canvas.height : canvas.width;
  c.height = swap ? canvas.width : canvas.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((-rot * Math.PI) / 180);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return c;
}

const canvasBlob = (c, type = 'image/png') => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), type));

async function exportPdf() {
  if (working || !state.page) return;
  const base = state.name.replace(/\.[^.]+$/, '') || 'worksheet';
  const my = job;
  busy('Preparing the PDF…');
  try {
    let out = null;
    if (state.kind === 'pdf') {
      const doc = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
      if (doc.isEncrypted) {
        // pdf-lib cannot write into an encrypted PDF (one with editing
        // restrictions), so the copy is built from page images instead.
        out = await imagePdf(my);
        if (out) announce('This PDF has editing restrictions, so the fixed copy is made of page images. It prints the same, but its text cannot be selected.');
      } else {
        const pages = doc.getPages();
        const n = Math.min(pages.length, MAX_PAGES);
        for (let i = 0; i < n; i++) {
          busy(`Fixing page ${i + 1} of ${n}…`);
          const p = i === state.pageIndex ? state.page : await preparePage(i);
          if (my !== job) return;
          if (!p.plan.patterned.length) continue;
          if (!p.overlay) buildFix(p);
          if (!p.touched.size) continue;
          const png = await doc.embedPng(await overlayPng(p));
          const [x0, y0, x1, y1] = p.view;
          pages[i].drawImage(png, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
          if (i !== state.pageIndex) { p.img = null; p.overlay = null; p.fixedImg = null; }
        }
        out = await doc.save();
      }
    } else {
      out = await imagePdf(my);
    }
    if (!out || my !== job) return;
    download(new Blob([out], { type: 'application/pdf' }), `${base}-print-safe.pdf`);
    announce('PDF ready.');
  } catch (err) {
    console.error(err);
    showError('The PDF could not be created. Try “Download image” instead.');
  } finally {
    if (my === job) idle();
  }
}

// A PDF made of page images: used for single images and for PDFs that
// pdf-lib cannot edit. Each page keeps its size on paper.
async function imagePdf(my) {
  const doc = await PDFDocument.create();
  const n = state.kind === 'pdf' ? Math.min(state.pageCount, MAX_PAGES) : 1;
  for (let i = 0; i < n; i++) {
    busy(n > 1 ? `Fixing page ${i + 1} of ${n}…` : 'Preparing the PDF…');
    const p = i === state.pageIndex ? state.page : await preparePage(i);
    if (my !== job) return null;
    if (p.plan.patterned.length && !p.fixedImg) buildFix(p);
    const img = p.fixedImg || p.img;
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), c.width, c.height), 0, 0);
    const png = await doc.embedPng(new Uint8Array(await (await canvasBlob(c)).arrayBuffer()));
    const w = c.width / p.scale, h = c.height / p.scale;
    doc.addPage([w, h]).drawImage(png, { x: 0, y: 0, width: w, height: h });
    if (i !== state.pageIndex) { p.img = null; p.overlay = null; p.fixedImg = null; }
  }
  return doc.save();
}

async function exportPng() {
  if (working || !state.page) return;
  const p = state.page;
  const c = document.createElement('canvas');
  c.width = p.img.width; c.height = p.img.height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray((p.fixedImg || p.img).data), c.width, c.height), 0, 0);
  const base = state.name.replace(/\.[^.]+$/, '') || 'worksheet';
  const suffix = state.kind === 'pdf' && state.pageCount > 1 ? `-p${state.pageIndex + 1}` : '';
  download(await canvasBlob(c), `${base}${suffix}-print-safe.png`);
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------------------------------------------------------------------------
// UI plumbing
// ---------------------------------------------------------------------------

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
function announce(msg) { $('status').textContent = ''; setTimeout(() => { $('status').textContent = msg; }, 30); }

// While busy the work view is inert: no second file, no clicks on stale
// results. Focus goes back where it was, or to a sensible neighbour.
let working = false;
let focusBefore = null;
function busy(msg) {
  if (!working) {
    working = true;
    focusBefore = document.activeElement;
    $('work').inert = true;
    announce(msg);
  }
  $('busy').hidden = false;
  $('busy-text').textContent = msg;
}
function idle() {
  working = false;
  $('busy').hidden = true;
  $('work').inert = false;
  const f = focusBefore;
  focusBefore = null;
  if (!f || f === document.body || !f.isConnected) return;
  if (f.offsetParent !== null && !f.disabled) { f.focus(); return; }
  if (f.id === 'next' && !$('prev').disabled) $('prev').focus();
  else if (f.id === 'prev' && !$('next').disabled) $('next').focus();
}

function showWork(name) {
  $('start').hidden = true;
  $('work').hidden = false;
  $('file-name').textContent = name;
  $('summary').className = 'summary';
  $('summary').innerHTML = '';
  $('issues').innerHTML = '';
  $('text-issues').innerHTML = '';
  $('export').hidden = true;
  $('pager').hidden = true;
  $('fix').hidden = false;
  $('fix').disabled = true;
  $('undo').hidden = true;
  const c = $('view');
  c.width = 1; c.height = 1;
  $('caption').textContent = '';
}

function showStart() {
  if (working) return;
  job++;
  releaseFile();
  $('work').hidden = true;
  $('start').hidden = false;
  $('file').value = '';
  $('file').focus();
}

function showError(msg) {
  const sum = $('summary');
  sum.className = 'summary is-fail';
  sum.innerHTML = `<p class="big">Something went wrong</p><p>${esc(msg)}</p>`;
  announce('Something went wrong. ' + msg);
}

function bind() {
  $('file').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) openFile(f); });
  const drop = $('drop');
  for (const ev of ['dragenter', 'dragover']) document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || e.target === document.documentElement) drop.classList.remove('over'); });
  document.addEventListener('drop', (e) => { const f = e.dataTransfer?.files?.[0]; if (f) openFile(f); });
  $('keys').addEventListener('change', (e) => { state.keys = e.target.checked; });
  for (const b of document.querySelectorAll('[data-sample]')) {
    b.addEventListener('click', async () => {
      const name = b.dataset.sample;
      if (working) return;
      try {
        const res = await fetch(`samples/${name}`);
        if (!res.ok) throw new Error(res.status);
        await openBytes(name, new Uint8Array(await res.arrayBuffer()), 'pdf');
      } catch (err) { console.error(err); failOpen('pdf', err, name); }
    });
  }
  $('new-file').addEventListener('click', showStart);
  $('prev').addEventListener('click', () => goToPage(state.pageIndex - 1));
  $('next').addEventListener('click', () => goToPage(state.pageIndex + 1));
  $('fix').addEventListener('click', applyFix);
  $('undo').addEventListener('click', undoFix);
  $('dl-pdf').addEventListener('click', exportPdf);
  $('dl-png').addEventListener('click', exportPng);
  for (const b of document.querySelectorAll('[data-view]')) {
    b.addEventListener('click', () => { state.view = b.dataset.view; renderView(); });
  }
  for (const b of document.querySelectorAll('[data-after]')) {
    b.addEventListener('click', () => {
      state.compare = b.dataset.after === '2';
      state.after = b.dataset.after !== '0';
      renderView();
    });
  }
  $('split').addEventListener('input', (e) => setSplit(Number(e.target.value) / 100));
  const view = $('view');
  let dragging = null;
  const fromPointer = (e) => { const r = view.getBoundingClientRect(); setSplit((e.clientX - r.left) / r.width); };
  view.addEventListener('pointerdown', (e) => {
    if (!state.compare) return;
    dragging = e.pointerId;
    view.setPointerCapture(e.pointerId);
    fromPointer(e);
  });
  view.addEventListener('pointermove', (e) => { if (dragging === e.pointerId) fromPointer(e); });
  for (const ev of ['pointerup', 'pointercancel']) view.addEventListener(ev, () => { dragging = null; });
  // The divider handle follows the visible part of a long page.
  for (const ev of ['scroll', 'resize']) window.addEventListener(ev, () => { if (state.compare && state.page && !$('work').hidden) repaint(); }, { passive: true });
  $('cvd').addEventListener('change', (e) => { state.cvd = e.target.value; renderView(); });
  for (const r of document.querySelectorAll('input[name="sens"]')) {
    r.addEventListener('change', () => { state.sens = r.value; reevaluate(); });
  }
  $('include-warn').addEventListener('change', (e) => { state.includeWarn = e.target.checked; reevaluate(); });
  // Single-key shortcuts (O, B, C, A). They can be turned off in Settings and
  // ignore keys pressed with Ctrl, Cmd or Alt.
  document.addEventListener('keydown', (e) => {
    if (!state.keys || working || !state.page || $('work').hidden || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target.closest('input, select, textarea, [contenteditable]')) return;
    const keys = { o: 'original', b: 'grey', c: 'cvd' };
    if (keys[e.key]) { state.view = keys[e.key]; renderView(); }
    if (e.key === 'a' && state.fixed) { state.after = state.compare ? true : !state.after; state.compare = false; renderView(); }
  });
}

function reevaluate() {
  if (!state.page) return;
  state.selected = null;
  state.highlight = null;
  evaluate(state.page);
  renderAll();
  announce(summaryText().big);
}

function registerOffline() {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (location.protocol !== 'https:' && !local) return;
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    $('offline').hidden = false;
  }).catch(() => {});
}

bind();
registerOffline();

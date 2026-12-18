// Builds three synthetic sample worksheets as vector PDFs (selectable text).
// They are made-up teaching sheets for the demo, not real classroom material.
// Usage: node tools/make-samples.mjs
import fs from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const A4 = [595.28, 841.89];
const col = (h) => rgb(...[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
const BLACK = rgb(0.1, 0.1, 0.12), GREY = rgb(0.45, 0.45, 0.5);

async function base(title, subtitle) {
  const doc = await PDFDocument.create();
  const page = doc.addPage(A4);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawText(title, { x: 56, y: 780, size: 20, font: bold, color: BLACK });
  page.drawText(subtitle, { x: 56, y: 760, size: 10.5, font, color: GREY });
  page.drawLine({ start: { x: 56, y: 750 }, end: { x: 539, y: 750 }, thickness: 0.6, color: GREY });
  page.drawText('Name: ______________________        Class: ________', { x: 56, y: 728, size: 10.5, font, color: BLACK });
  return { doc, page, font, bold };
}

function axes(page, font, x0, y0, w, h, xlabel, ylabel, xticks) {
  page.drawLine({ start: { x: x0, y: y0 }, end: { x: x0 + w, y: y0 }, thickness: 0.8, color: BLACK });
  page.drawLine({ start: { x: x0, y: y0 }, end: { x: x0, y: y0 + h }, thickness: 0.8, color: BLACK });
  xticks.forEach((t, i) => {
    const x = x0 + (i / (xticks.length - 1)) * w;
    page.drawLine({ start: { x, y: y0 }, end: { x, y: y0 - 4 }, thickness: 0.8, color: BLACK });
    page.drawText(String(t), { x: x - 3, y: y0 - 15, size: 8.5, font, color: BLACK });
  });
  page.drawText(xlabel, { x: x0 + w / 2 - 20, y: y0 - 30, size: 9.5, font, color: BLACK });
  page.drawText(ylabel, { x: x0 - 34, y: y0 + h / 2 - 20, size: 9.5, font, color: BLACK, rotate: { type: 'degrees', angle: 90 } });
}

function paragraph(page, font, lines, x, y, size = 11, lead = 17) {
  lines.forEach((t, i) => page.drawText(t, { x, y: y - i * lead, size, font, color: BLACK }));
}

// 1. English: line graph with the default matplotlib palette.
async function predatorPrey() {
  const { doc, page, font, bold } = await base('Population changes in a lake', 'Biology · Year 9 · Worksheet 4 (sample made for the Print-Safe demo)');
  const x0 = 80, y0 = 410, w = 440, h = 220;
  axes(page, font, x0, y0, w, h, 'Week', 'Population', [0, 2, 4, 6, 8, 10, 12]);
  const series = [
    { name: 'Prey (fish)', c: '#2ca02c', f: (t) => 0.55 + 0.38 * Math.sin(t * 0.9 - 0.6) },
    { name: 'Predators (pike)', c: '#d62728', f: (t) => 0.5 + 0.32 * Math.sin(t * 0.9 - 2.0) },
    { name: 'Water temperature', c: '#1f77b4', f: (t) => 0.45 + 0.28 * Math.sin(t * 0.55 + 1.2) },
    { name: 'Rainfall', c: '#ff7f0e', f: (t) => 0.62 + 0.25 * Math.cos(t * 0.75) },
  ];
  for (const s of series) {
    let d = '';
    for (let i = 0; i <= 120; i++) {
      const t = (i / 120) * 12;
      const px = (i / 120) * w, py = -s.f(t) * h;
      d += (i ? ' L ' : 'M ') + px.toFixed(2) + ' ' + py.toFixed(2);
    }
    page.drawSvgPath(d, { x: x0, y: y0, borderColor: col(s.c), borderWidth: 2.2 });
  }
  // Legend with line swatches, as plotting software draws it.
  series.forEach((s, i) => {
    const ly = y0 + h + 62 - i * 15;
    page.drawLine({ start: { x: 330, y: ly + 3 }, end: { x: 356, y: ly + 3 }, thickness: 2.2, color: col(s.c) });
    page.drawText(s.name, { x: 362, y: ly, size: 9.5, font, color: BLACK });
  });
  page.drawText('Questions', { x: 56, y: 360, size: 13, font: bold, color: BLACK });
  paragraph(page, font, [
    '1. Which line shows the predators? Explain how you can tell.',
    '2. Shade the area under the red line between week 4 and week 8.',
    '3. What happens to the green line about two weeks after the red line peaks?',
    '4. Does rainfall (the orange line) seem to affect the prey? Give evidence.',
  ], 56, 335);
  return doc.save();
}

// 2. Spanish: weather map with filled areas, including yellow.
async function weatherMap() {
  const { doc, page, font, bold } = await base('El tiempo de mañana', 'Ciencias sociales · 2.º ESO · Ficha 7 (ejemplo creado para la demo de Print-Safe)');
  // A small made-up region split into zones that share borders.
  const gx = [0, 105, 215, 330], gy = [0, 95, 200, 300];
  const jit = (i, j) => [((i * 37 + j * 17) % 23) - 11, ((i * 29 + j * 41) % 21) - 10];
  const P = (i, j) => {
    const edge = i === 0 || j === 0 || i === 3 || j === 3;
    const [dx, dy] = edge ? [((i + j) % 2) * 9 - 4, ((i * j) % 3) * 6 - 6] : jit(i, j);
    return [gx[i] + dx, gy[j] + dy];
  };
  const zones = [
    ['#d62728', '#2ca02c', '#2ca02c'],
    ['#ffff33', '#d62728', '#2ca02c'],
    ['#ffff33', '#ffff33', '#d62728'],
  ];
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < 3; i++) {
      const pts = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)];
      const d = 'M ' + pts.map(([x, y]) => `${x} ${y}`).join(' L ') + ' Z';
      page.drawSvgPath(d, { x: 80, y: 700, color: col(zones[j][i]), borderColor: BLACK, borderWidth: 0.8 });
    }
  }
  page.drawText('Leyenda', { x: 470, y: 690, size: 11, font: bold, color: BLACK });
  [['#d62728', 'Tormenta'], ['#2ca02c', 'Lluvia'], ['#ffff33', 'Sol']].forEach(([c, t], i) => {
    page.drawRectangle({ x: 470, y: 662 - i * 22, width: 18, height: 12, color: col(c), borderColor: BLACK, borderWidth: 0.6 });
    page.drawText(t, { x: 494, y: 664 - i * 22, size: 10, font, color: BLACK });
  });
  page.drawText('Actividades', { x: 56, y: 320, size: 13, font: bold, color: BLACK });
  paragraph(page, font, [
    '1. Colorea de rojo en tu mapa mudo las zonas con riesgo de tormenta.',
    '2. ¿Cuántas zonas verdes hay? ¿Dónde están?',
    '3. Rodea con un círculo la zona amarilla y escribe qué tiempo hará.',
  ], 56, 295);
  return doc.save();
}

// 3. Catalan: bar chart in blue and red (same grey on a B/W copy).
async function barChart() {
  const { doc, page, font, bold } = await base('Vendes de la cantina', 'Matemàtiques · 1r ESO · Fitxa 3 (exemple creat per a la demo de Print-Safe)');
  const x0 = 80, y0 = 430, w = 440, h = 240;
  const months = ['Set', 'Oct', 'Nov', 'Des', 'Gen', 'Feb'];
  axes(page, font, x0, y0, w, h, 'Mes', 'Unitats venudes', ['', '', '', '', '', '', '']);
  const a = [120, 150, 170, 90, 140, 160], b = [100, 160, 130, 110, 170, 120];
  const max = 200, slot = w / months.length;
  months.forEach((m, i) => {
    const xs = x0 + i * slot + 12;
    page.drawRectangle({ x: xs, y: y0, width: 22, height: (a[i] / max) * h, color: col('#1f77b4') });
    page.drawRectangle({ x: xs + 24, y: y0, width: 22, height: (b[i] / max) * h, color: col('#d62728') });
    page.drawText(m, { x: xs + 14, y: y0 - 15, size: 9, font, color: BLACK });
  });
  [['#1f77b4', 'Entrepans'], ['#d62728', 'Begudes']].forEach(([c, t], i) => {
    page.drawRectangle({ x: 400, y: y0 + h + 30 - i * 18, width: 14, height: 10, color: col(c) });
    page.drawText(t, { x: 420, y: y0 + h + 31 - i * 18, size: 10, font, color: BLACK });
  });
  page.drawText('Preguntes', { x: 56, y: 360, size: 13, font: bold, color: BLACK });
  paragraph(page, font, [
    '1. En quins mesos les barres vermelles són més altes que les blaves?',
    '2. Calcula la diferència entre la barra blava i la vermella del mes de gener.',
    '3. Quin mes es van vendre més begudes?',
  ], 56, 335);
  return doc.save();
}

const out = new URL('../app/samples/', import.meta.url);
fs.writeFileSync(new URL('predator-prey-en.pdf', out), await predatorPrey());
fs.writeFileSync(new URL('mapa-tiempo-es.pdf', out), await weatherMap());
fs.writeFileSync(new URL('vendes-cantina-ca.pdf', out), await barChart());
console.log('samples written');

// Finds sentences that point at things by colour alone, in English, Spanish
// and Catalan, and proposes a non-colour cue once the fix is known.

const COLOURS = {
  red: { en: ['red'], es: ['rojo', 'roja', 'rojos', 'rojas'], ca: ['vermell', 'vermella', 'vermells', 'vermelles'] },
  green: { en: ['green'], es: ['verde', 'verdes'], ca: ['verd', 'verda', 'verds', 'verdes'] },
  blue: { en: ['blue'], es: ['azul', 'azules'], ca: ['blau', 'blava', 'blaus', 'blaves'] },
  yellow: { en: ['yellow'], es: ['amarillo', 'amarilla', 'amarillos', 'amarillas'], ca: ['groc', 'groga', 'grocs', 'grogues'] },
  orange: { en: ['orange'], es: ['naranja', 'naranjas'], ca: ['taronja', 'taronges'] },
  purple: { en: ['purple', 'violet'], es: ['morado', 'morada', 'morados', 'moradas', 'violeta', 'violetas', 'lila'], ca: ['lila', 'liles', 'morat', 'morada', 'violeta'] },
  pink: { en: ['pink'], es: ['rosa', 'rosas', 'rosado', 'rosada'], ca: ['rosa', 'roses'] },
  brown: { en: ['brown'], es: ['marrón', 'marrones'], ca: ['marró', 'marrons'] },
  teal: { en: ['teal', 'turquoise', 'cyan'], es: ['turquesa', 'cian'], ca: ['turquesa'] },
  grey: { en: ['grey', 'gray'], es: ['gris', 'grises'], ca: ['gris', 'grisa', 'grisos', 'grises'] },
};

// Function words used only to guess the language of a line. Words that
// Spanish and Catalan share (de, la, que, del…) are left out: they cannot
// tell the two apart.
const STOP = {
  en: ['the', 'of', 'and', 'which', 'what', 'is', 'are', 'how', 'between', 'line', 'area', 'does', 'with', 'your', 'under', 'in', 'shows', 'week'],
  es: ['el', 'los', 'las', 'y', 'con', 'qué', 'cuál', 'cuántas', 'cuántos', 'dónde', 'tu', 'zona', 'zonas', 'por', 'línea', 'semana', 'son', 'meses', 'muestra', 'esta', 'este', 'más'],
  ca: ['els', 'les', 'i', 'amb', 'quin', 'quina', 'quins', 'quines', 'són', 'mesos', 'barra', 'barres', 'dels', 'per', 'línia', 'setmana', 'és', 'què', 'mostra', 'aquesta', 'aquest', 'fes', 'casella'],
};
// Asking students to use a colour: a colouring verb earlier in the sentence,
// then the colour after a preposition ("colour the best result IN green",
// "colorea DE rojo", "pinta DE vermell") or next to a pencil word ("a red
// pencil", "el lápiz rojo").
const USE_PREP = { en: ['in', 'with'], es: ['de', 'con'], ca: ['de', 'amb'] };
const USE_VERB = {
  en: ['colour', 'color', 'shade', 'paint', 'highlight', 'fill', 'draw', 'mark', 'underline', 'circle', 'use', 'trace', 'tick'],
  es: ['colorea', 'colorear', 'colorad', 'colore', 'pinta', 'pintar', 'pinte', 'sombrea', 'sombrear', 'subraya', 'subrayar', 'marca', 'marcar', 'rellena', 'rellenar', 'usa', 'utiliza', 'dibuja', 'resalta', 'rodea', 'traza'],
  ca: ['acoloreix', 'acolorir', 'acoloriu', 'pinta', 'pintar', 'pinteu', 'ombreja', 'ombrejar', 'subratlla', 'subratllar', 'marca', 'marcar', 'omple', 'omplir', 'utilitza', 'dibuixa', 'ressalta', 'encercla', 'colora', 'colorar'],
};
const PENCIL = ['pencil', 'pen', 'crayon', 'marker', 'highlighter', 'felt', 'lápiz', 'lápices', 'rotulador', 'bolígrafo', 'cera', 'llapis', 'retolador', 'bolígraf'];

// Phrases that need no gender or number agreement with the noun.
const PLAIN = {
  line: { en: 'solid', es: 'de trazo continuo', ca: 'de traç continu' },
  area: { en: 'plain', es: 'sin rayas', ca: 'sense ratlles' },
};

const words = (s) => s.toLowerCase().normalize('NFC').match(/[\p{L}·]+/gu) || [];

export function detectLanguage(line) {
  const w = words(line);
  // Function words first; colour words break ties ("Pinta de vermell" is Catalan).
  const score = Object.entries(STOP).map(([lang, list]) => {
    const colours = Object.values(COLOURS).flatMap((c) => c[lang]);
    const own = Object.entries(COLOURS).flatMap(([, c]) => c[lang].filter((x) => !Object.entries(c).some(([l, xs]) => l !== lang && xs.includes(x))));
    return [lang, w.filter((x) => list.includes(x)).length * 10 + w.filter((x) => own.includes(x)).length * 3 + w.filter((x) => colours.includes(x)).length];
  });
  score.sort((a, b) => b[1] - a[1]);
  return score[0][1] > 0 ? score[0][0] : 'en';
}

export function findColourText(lines) {
  const found = [];
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const lang = detectLanguage(line);
    const tokens = words(line);
    tokens.forEach((t, idx) => {
      for (const [colour, byLang] of Object.entries(COLOURS)) {
        if (!(byLang[lang] || []).includes(t)) continue;
        const verb = tokens.slice(Math.max(0, idx - 8), idx).some((x) => USE_VERB[lang].includes(x));
        const prep = USE_PREP[lang].includes(tokens[idx - 1]);
        const pencil = PENCIL.includes(tokens[idx - 1]) || PENCIL.includes(tokens[idx + 1]);
        found.push({ line, lang, colour, word: t, kind: (verb && prep) || pencil ? 'use' : 'reference' });
      }
    });
  }
  return found;
}

// After the fix: the cue to add after the colour word, in the sheet's
// language. `shape` is 'line' or 'area' for the ink the word refers to.
export function cueFor(hit, inkId, plan, patterns, shape) {
  if (!plan || !plan.patterned.length) return null;
  if (plan.patternOf.has(inkId)) {
    const p = patterns[plan.patternOf.get(inkId)];
    return p.names[hit.lang][shape === 'area' ? 1 : 0];
  }
  return PLAIN[shape === 'area' ? 'area' : 'line'][hit.lang];
}

// Insert each cue right after its colour word. Returns segments so the UI can
// mark what was added. Inside parentheses the cue goes in square brackets.
export function rewriteLine(line, items) {
  const found = [];
  for (const { word, cue } of items) {
    const re = new RegExp(`(^|[^\\p{L}])(${word})(?![\\p{L}])`, 'giu');
    let m;
    while ((m = re.exec(line))) {
      const at = m.index + m[1].length + m[2].length;
      if (!found.some((f) => f.at === at)) { found.push({ at, cue }); break; }
    }
  }
  if (!found.length) return null;
  found.sort((x, y) => x.at - y.at);
  const segs = [];
  let pos = 0;
  for (const { at, cue } of found) {
    const before = line.slice(0, at);
    const depth = (before.match(/\(/g) || []).length - (before.match(/\)/g) || []).length;
    segs.push({ text: line.slice(pos, at) });
    segs.push({ text: depth > 0 ? ` [${cue}]` : ` (${cue})`, added: true });
    pos = at;
  }
  segs.push({ text: line.slice(pos) });
  return segs;
}

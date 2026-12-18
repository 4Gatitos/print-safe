# Print-Safe

Check a worksheet before it goes to the photocopier.

**Try it:** https://4gatitos.github.io/print-safe/ (runs in the browser, uploads nothing; four sample sheets included)

![A worksheet made in Word and Excel, shown as a black-and-white copy: before the fix on the left, where two lines are the same grey, and after it on the right, where one of them is dashed](docs/screenshots/compare.png)

Teachers prepare worksheets, exams and figures in colour, then print them in
black and white, or hand them to a class where some students are colour-blind.
A key that says "red = predators, blue = temperature" stops working when both
turn into the same grey, and "shade the area under the red line" cannot be
answered by a student who can't tell red from green.

Print-Safe finds those problems and fixes only them:

1. **Black-and-white copy.** Finds pairs of colours that become the same grey,
   and light colours that almost vanish on white paper.
2. **Colour vision.** Simulates the three main types of colour blindness and
   finds pairs that look alike.
3. **Colour-only wording.** Finds sentences that point at things by colour
   alone, in English, Spanish and Catalan.
4. **Minimal fix.** Picks the fewest colours that need a pattern so that every
   clashing pair differs in texture (dashes along lines, hatching on areas),
   keeps all colours, never touches text, and suggests matching wording, for
   example "the red (solid) line" or "la zona amarilla (con rayas inversas)".
5. **Before and after, side by side.** Drag the divider across the page in the
   black-and-white or colour-blind view to see what changed.
6. **Print-ready export.** For a PDF, the fix is added as a layer on top of each
   page, so text stays selectable. Images export as PNG or PDF.

It also leaves things alone on purpose: text, small marks, boxes with text on
them, lines that are already dashed, and colour scales (reported, not
patterned).

Everything runs in the browser, works offline after the first visit, and
uploads nothing. The tool itself works with the keyboard and a screen reader:
every control is a real button with a name, focus stays where you are, results
are announced, and the single-key shortcuts can be turned off.

## Screenshots

| Colour-blind view | Wording in the sheet's language | On a phone |
|---|---|---|
| ![Line graph in the deuteranopia simulation, before and after the fix](docs/screenshots/colour-blind.png) | ![Catalan questions that rely on colour, with suggested wording](docs/screenshots/wording.png) | ![The compare view on a phone](docs/screenshots/mobile.png) |

## Run it

No build step. Any static server works; this one sets the right MIME types:

```
node tools/serve.mjs 3041
```

Then open http://localhost:3041/ and try one of the four sample sheets.

## Tests

```
node tools/test-core.mjs
```

checks CIEDE2000 against published reference pairs (Sharma, Wu and Dalal,
2005) and against values from scikit-image, runs the whole pipeline on a
synthetic four-series chart in `tools/fixtures`, checks three cases found
with real figures (a colour scale is left alone, a solid and a dashed line are
already told apart, lettering in a patterned colour stays untouched), and
checks the wording rules ("Predators are shown in red" points at a colour,
"Colour the best result in green" and "Pinta de vermell" ask students to use
one) and colour names (a pale green box is "green", not "yellow").

`tools/bench/` runs the same core on a folder of PDFs or images and draws
before/after contact sheets (`render.py`, then `check.mjs`, then `sheet.py`).
During the hackathon it was run on a chart made in Excel with the Office
default colours and on 32 charts and maps from OpenStax textbooks. Those
figures are licensed CC BY-NC-SA 4.0 and are not included here.

In the browser it was also run on difficult files: a 4-page and a 60-page PDF,
a rotated page, a page with a crop box, a password-protected PDF, one with
editing restrictions, a damaged PDF, a text file, a transparent PNG, a 60 × 40
and a 9000 × 6000 image, WebP and JPEG, a blank page, a scan-like page with no
text, and a sheet with coloured boxes behind text. Each one opened with a clear
result or a clear message, and the exported PDFs kept their rotation and crop.

`node tools/make-samples.mjs` rebuilds the three drawn sample PDFs. The fourth,
`plant-growth-en.pdf`, was made in Word with a chart pasted from Excel in the
default Office colours. All four are made-up sheets created for the demo, not
real classroom material.

## How it works

- **Inks.** The page is rendered at 144 dpi (PDF.js). Colours are grouped in a
  5-bit RGB histogram, clustered in CIELAB, and anti-aliased edges, blends
  where lines cross and JPEG fringes are folded back into their ink or dropped.
- **Colour vision.** Machado, Oliveira and Fernandes (2009) matrices at
  severity 1.0, applied in linear RGB; pairs compared with CIEDE2000.
- **Black and white.** Two common colour-to-grey conversions (Rec. 601 luma and
  CIE luminance); the worse one counts. Thresholds are on the L* scale.
- **What is not an ink.** Greys made of thin horizontal or vertical strokes
  (gridlines, rules) and greys hugging black text are dropped; a mid grey that
  forms its own bars or lines (Excel's third default colour) is kept. A colour
  that blends gradually into its neighbours (a colour scale, relief shading, a
  photo) is set aside and reported: patterns cannot fix graded colour.
- **Existing styles.** A line drawn as many short pieces is already dashed or
  dotted; a solid line and a dashed one are not flagged as a clash.
- **Fix.** Minimum vertex cover over the failing pairs (exhaustive up to 16
  colours, ties broken by fewer changed pixels), a different pattern per
  colour, geodesic dashes that follow each line, hatching for areas and hollow
  centres for small markers. Pale colours get dark gaps instead of white ones.
  Text boxes from the PDF are excluded, and in images small thin shapes with
  no filled blob (lettering) are left alone. A filled box with text on it (a
  "key facts" box, a table header) is never patterned: a pale one fading on a
  copy is harmless, and hatching would make its text harder to read. A colour
  only counts as fixed if pixels really changed.
- **Wording.** Colour words and simple patterns in English, Spanish and
  Catalan; "colorea de rojo" (use a colour) is told apart from "la zona roja"
  (point at a colour).

## Limits

- Thresholds are provisional and shown on every finding. Simulations are
  approximations, and real copiers differ.
- It has not been tested with colour-blind students or teachers yet.
- Heavily compressed, low-resolution photos produce false colours. Scanned
  PDFs have no text, so the wording check does not run on them.
- Colour scales, heat maps and shaded maps are reported, not fixed. A broad
  flat band inside a rainbow scale can still be taken for a separate colour.
- In images, coloured labels are recognised by shape; a label that touches
  its line becomes part of the line and gets the same dashes.
- Long PDFs: the first 40 pages are checked and fixed; the rest are copied
  unchanged, and the app says so. Very large pages (posters) are rendered at a
  lower resolution so they fit in memory.
- PDFs with editing restrictions are exported as page images: they print the
  same, but their text cannot be selected. Password-protected PDFs cannot be
  opened; the app explains how to save an unprotected copy.

## AI use

Built during Ryze Hacks 2026 with Claude (Anthropic) as an AI coding
assistant, which wrote most of the code. The app itself uses no AI model and
makes no network calls. The voice-over in the demo video is AI-generated
(ElevenLabs v4 through Higgsfield, a stock voice).

## Licence

MIT, see `LICENSE`. Third-party code keeps its own licence:

## Third-party code

- [PDF.js](https://mozilla.github.io/pdf.js/) 6.5.438, Apache-2.0 (`app/vendor/pdf*.mjs`), with
  its image decoders (`app/vendor/wasm/`: OpenJPEG, BSD-2-Clause; PDFium
  JBIG2, BSD-3-Clause; qcms, MIT), standard fonts (`app/vendor/standard_fonts/`:
  Foxit fonts, BSD-3-Clause; Liberation Sans, GPL-2.0 with the font exception)
  and ICC profile (`app/vendor/iccs/`, CC0). Each folder keeps its licence
  files.
- [pdf-lib](https://pdf-lib.js.org/) 1.17.1, MIT (`app/vendor/pdf-lib.esm.min.js`)

/**
 * Score -> PDF.
 *
 * Everything is drawn as vectors with jsPDF: no music font is embedded, so the
 * clefs, accidentals and rests are hand-built paths. Good enough to read and
 * play from, and it keeps the bundle small.
 */

import { jsPDF } from 'jspdf';
import { keyName, type Score } from './model';
import {
  BASS_BOTTOM_STEP,
  TREBLE_BOTTOM_STEP,
  beamGroups,
  keySignatureAlters,
  layoutMeasures,
  type LaidOutNote,
} from './notation';

const PAGE = { width: 595.28, height: 841.89 }; // A4 in points
const MARGIN = { left: 48, right: 48, top: 56, bottom: 52 };
const SPACE = 6.2; // one staff space
const STAFF_HEIGHT = SPACE * 4;
const STAFF_GAP = SPACE * 7; // treble bottom -> bass top
const SYSTEM_HEIGHT = STAFF_HEIGHT * 2 + STAFF_GAP + SPACE * 8;
const BARS_PER_SYSTEM = 4;

const INK = 20;

interface Ctx {
  doc: jsPDF;
  contentWidth: number;
}

function setInk(doc: jsPDF, width = 0.7): void {
  doc.setDrawColor(INK, INK, INK);
  doc.setFillColor(INK, INK, INK);
  doc.setLineWidth(width);
}

function drawStaff(doc: jsPDF, x: number, y: number, width: number): void {
  setInk(doc, 0.55);
  for (let i = 0; i < 5; i++) {
    const ly = y + i * SPACE;
    doc.line(x, ly, x + width, ly);
  }
}

/**
 * Stroked G clef: a long S-shaped stem crossing the staff plus a loop around
 * the second line from the bottom (the G it names).
 */
function drawTrebleClef(doc: jsPDF, x: number, staffTop: number): void {
  const u = SPACE;
  const cx = x + u * 1.15;
  const gLine = staffTop + u * 3;
  setInk(doc, u * 0.24);

  doc.lines(
    [
      [-u * 1.5, u * 1.1, u * 0.6, u * 2.6, -u * 0.35, u * 3.4],
      [-u * 1.1, u * 0.8, -u * 1.6, -u * 1.0, -u * 0.1, -u * 1.5],
      [u * 1.2, -u * 0.5, u * 1.9, u * 1.1, u * 1.15, u * 2.6],
      [-u * 0.5, u * 1.0, -u * 1.5, u * 1.35, -u * 2.2, u * 0.7],
    ],
    cx + u * 0.5,
    staffTop - u * 1.0,
    [1, 1],
    'S',
    false,
  );

  // loop around the G line
  doc.lines(
    [
      [u * 1.05, -u * 0.5, u * 1.05, u * 0.95, 0, u * 1.35],
      [-u * 1.05, u * 0.4, -u * 1.05, -u * 0.95, 0, -u * 1.35],
    ],
    cx - u * 0.62,
    gLine - u * 0.68,
    [1, 1],
    'S',
    true,
  );
}

/** Stroked F clef: comma-shaped hook anchored on the F line, plus two dots. */
function drawBassClef(doc: jsPDF, x: number, staffTop: number): void {
  const u = SPACE;
  const cx = x + u * 0.9;
  const fLine = staffTop + u * 1; // second line from the top

  setInk(doc, 0.5);
  doc.circle(cx, fLine, u * 0.52, 'F');

  setInk(doc, u * 0.26);
  doc.lines(
    [
      [u * 1.6, u * 0.1, u * 1.5, u * 1.5, u * 0.55, u * 2.4],
      [-u * 0.55, u * 0.55, -u * 1.1, u * 0.75, -u * 1.6, u * 0.75],
    ],
    cx + u * 0.35,
    fLine - u * 0.45,
    [1, 1],
    'S',
    false,
  );

  setInk(doc, 0.5);
  doc.circle(cx + u * 2.0, fLine - u * 0.75, u * 0.26, 'F');
  doc.circle(cx + u * 2.0, fLine + u * 0.75, u * 0.26, 'F');
}

function drawSharp(doc: jsPDF, x: number, y: number): void {
  const u = SPACE;
  setInk(doc, u * 0.13);
  doc.line(x - u * 0.22, y - u * 0.85, x - u * 0.22, y + u * 0.75);
  doc.line(x + u * 0.22, y - u * 0.75, x + u * 0.22, y + u * 0.85);
  setInk(doc, u * 0.3);
  doc.line(x - u * 0.48, y - u * 0.2, x + u * 0.48, y - u * 0.42);
  doc.line(x - u * 0.48, y + u * 0.48, x + u * 0.48, y + u * 0.26);
}

function drawFlat(doc: jsPDF, x: number, y: number): void {
  const u = SPACE;
  setInk(doc, u * 0.14);
  doc.line(x - u * 0.28, y - u * 1.25, x - u * 0.28, y + u * 0.55);
  doc.lines(
    [[u * 0.95, -u * 0.45, u * 0.5, u * 0.75, -u * 0.7, u * 0.62]],
    x - u * 0.28,
    y + u * 0.55,
    [1, 1],
    'S',
    false,
  );
}

function drawNatural(doc: jsPDF, x: number, y: number): void {
  const u = SPACE;
  setInk(doc, u * 0.13);
  doc.line(x - u * 0.26, y - u * 0.85, x - u * 0.26, y + u * 0.7);
  doc.line(x + u * 0.26, y - u * 0.7, x + u * 0.26, y + u * 0.85);
  setInk(doc, u * 0.26);
  doc.line(x - u * 0.26, y - u * 0.18, x + u * 0.26, y - u * 0.34);
  doc.line(x - u * 0.26, y + u * 0.4, x + u * 0.26, y + u * 0.24);
}

function drawAccidental(doc: jsPDF, alter: number, x: number, y: number): void {
  if (alter > 0) drawSharp(doc, x, y);
  else if (alter < 0) drawFlat(doc, x, y);
  else drawNatural(doc, x, y);
}

/** Whole-measure rest: the hanging block under the second line. */
function drawWholeRest(doc: jsPDF, x: number, staffTop: number): void {
  const u = SPACE;
  setInk(doc, 0.5);
  doc.rect(x - u * 0.7, staffTop + u * 1, u * 1.4, u * 0.62, 'F');
}

function drawKeySignature(
  doc: jsPDF,
  x: number,
  staffTop: number,
  fifths: number,
  clef: 'treble' | 'bass',
): number {
  const alters = keySignatureAlters(fifths);
  if (alters.size === 0) return 0;
  const bottomStep = clef === 'treble' ? TREBLE_BOTTOM_STEP : BASS_BOTTOM_STEP;
  const staffBottom = staffTop + STAFF_HEIGHT;

  // Conventional octaves for signature accidentals, per clef.
  const sharpOctaves =
    clef === 'treble'
      ? { 3: 5, 0: 5, 4: 5, 1: 5, 5: 4, 2: 5, 6: 4 }
      : { 3: 3, 0: 3, 4: 3, 1: 3, 5: 2, 2: 3, 6: 2 };
  const flatOctaves =
    clef === 'treble'
      ? { 6: 4, 2: 5, 5: 4, 1: 5, 4: 4, 0: 5, 3: 4 }
      : { 6: 2, 2: 3, 5: 2, 1: 3, 4: 2, 0: 3, 3: 2 };

  const order = fifths > 0 ? [3, 0, 4, 1, 5, 2, 6] : [6, 2, 5, 1, 4, 0, 3];
  const octaves = (fifths > 0 ? sharpOctaves : flatOctaves) as Record<number, number>;
  const count = Math.min(7, Math.abs(fifths));

  let cursor = x;
  for (let i = 0; i < count; i++) {
    const letter = order[i];
    const step = octaves[letter] * 7 + letter;
    const y = staffBottom - (step - bottomStep) * (SPACE / 2);
    drawAccidental(doc, fifths > 0 ? 1 : -1, cursor + SPACE * 0.5, y);
    cursor += SPACE * 1.25;
  }
  return cursor - x + SPACE * 0.6;
}

function ledgerLines(doc: jsPDF, x: number, staffTop: number, offset: number): void {
  setInk(doc, 0.6);
  const staffBottom = staffTop + STAFF_HEIGHT;
  const half = SPACE / 2;
  const w = SPACE * 1.1;
  if (offset < -1) {
    for (let o = -2; o >= offset; o -= 2) {
      const y = staffBottom - o * half;
      doc.line(x - w, y, x + w, y);
    }
  } else if (offset > 9) {
    for (let o = 10; o <= offset; o += 2) {
      const y = staffBottom - o * half;
      doc.line(x - w, y, x + w, y);
    }
  }
}

interface PlacedNote {
  laid: LaidOutNote;
  x: number;
  y: number;
}

function drawNoteHeads(
  doc: jsPDF,
  staffTop: number,
  placed: PlacedNote[],
  stemUp: boolean,
  drawStems: boolean,
): void {
  const u = SPACE;
  const rx = u * 0.66;
  const ry = u * 0.5;

  for (const p of placed) {
    ledgerLines(doc, p.x, staffTop, p.laid.offset);
    setInk(doc, u * 0.16);
    if (p.laid.glyph.head === 'whole' || p.laid.glyph.head === 'half') {
      doc.ellipse(p.x, p.y, rx, ry, 'S');
      doc.ellipse(p.x, p.y, rx * 0.55, ry * 0.5, 'S');
    } else {
      doc.ellipse(p.x, p.y, rx, ry, 'F');
    }
    if (p.laid.accidental !== null) {
      drawAccidental(doc, p.laid.accidental, p.x - u * 1.55, p.y);
    }
    if (p.laid.glyph.dotted) {
      setInk(doc, 0.4);
      doc.circle(p.x + rx + u * 0.45, p.y - u * 0.1, u * 0.19, 'F');
    }
  }

  if (!drawStems || placed.length === 0) return;
  const glyph = placed[0].laid.glyph;
  if (glyph.head === 'whole') return;

  const ys = placed.map((p) => p.y);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const x = stemUp ? placed[0].x + rx - u * 0.08 : placed[0].x - rx + u * 0.08;
  const stemLength = u * 3.4;
  const yFrom = stemUp ? bottom : top;
  const yTo = stemUp ? top - stemLength : bottom + stemLength;
  setInk(doc, u * 0.16);
  doc.line(x, yFrom, x, yTo);

  for (let f = 0; f < glyph.flags; f++) {
    const fy = yTo + (stemUp ? 1 : -1) * f * u * 0.75;
    setInk(doc, u * 0.15);
    doc.lines(
      [[u * 0.9, stemUp ? u * 0.6 : -u * 0.6, u * 0.75, stemUp ? u * 1.5 : -u * 1.5, -u * 0.1, stemUp ? u * 2.0 : -u * 2.0]],
      x,
      fy,
      [1, 1],
      'S',
      false,
    );
  }
}

/** Beam a run of flagged notes: one thick line per beam level. */
function drawBeam(doc: jsPDF, groups: PlacedNote[][], stemUp: boolean): void {
  const u = SPACE;
  for (const group of groups) {
    if (group.length < 2) continue;
    const rx = u * 0.66;
    const xs = group.map((p) => (stemUp ? p.x + rx - u * 0.08 : p.x - rx + u * 0.08));
    const ys = group.map((p) => p.y);
    const stemLength = u * 3.6;
    const beamY = stemUp ? Math.min(...ys) - stemLength : Math.max(...ys) + stemLength;

    setInk(doc, u * 0.16);
    for (let i = 0; i < group.length; i++) {
      doc.line(xs[i], ys[i], xs[i], beamY);
    }
    const levels = Math.max(...group.map((p) => p.laid.glyph.flags));
    for (let l = 0; l < levels; l++) {
      const y = beamY + (stemUp ? 1 : -1) * l * u * 0.66;
      setInk(doc, u * 0.3);
      doc.line(xs[0], y, xs[xs.length - 1], y);
    }
  }
}

function drawHeader(ctx: Ctx, score: Score): number {
  const { doc, contentWidth } = ctx;
  doc.setTextColor(INK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(19);
  doc.text(score.title, MARGIN.left + contentWidth / 2, MARGIN.top, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  if (score.composer) {
    doc.text(score.composer, MARGIN.left + contentWidth, MARGIN.top + 16, { align: 'right' });
  }
  doc.setFontSize(9);
  // jsPDF's built-in fonts are WinAnsi only, so no U+2669 quarter-note glyph.
  doc.text(
    `${keyName(score.keyFifths)}  -  ${score.timeSignature[0]}/${score.timeSignature[1]}  -  ${Math.round(score.bpm)} BPM`,
    MARGIN.left,
    MARGIN.top + 16,
  );
  return MARGIN.top + 40;
}

function drawTimeSignature(
  doc: jsPDF,
  x: number,
  staffTop: number,
  sig: [number, number],
): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(SPACE * 2.2);
  doc.setTextColor(INK);
  doc.text(String(sig[0]), x, staffTop + SPACE * 1.9, { align: 'center' });
  doc.text(String(sig[1]), x, staffTop + SPACE * 3.9, { align: 'center' });
  return SPACE * 2.4;
}

export interface PdfOptions {
  /** Extra page listing the numeric genomes behind this rendering. */
  appendix?: { title: string; rows: [string, string][] }[];
  subtitle?: string;
}

export function renderScorePdf(score: Score, opts: PdfOptions = {}): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const contentWidth = PAGE.width - MARGIN.left - MARGIN.right;
  const ctx: Ctx = { doc, contentWidth };

  const measures = layoutMeasures(score);
  const beatsPerBar = score.timeSignature[0];
  // Dense transcriptions need more horizontal room per bar or the noteheads
  // collide; sparse ones would waste half the page at 2 bars a system.
  const notesPerBar = score.notes.length / Math.max(1, measures.length);
  const barsPerSystem = notesPerBar > 14 ? 2 : notesPerBar > 7 ? 3 : BARS_PER_SYSTEM;

  let y = drawHeader(ctx, score);
  if (opts.subtitle) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(110);
    doc.text(opts.subtitle, MARGIN.left, y - 12);
    doc.setTextColor(INK);
  }

  let page = 1;
  let systemIndex = 0;

  for (let m = 0; m < measures.length; m += barsPerSystem) {
    if (y + SYSTEM_HEIGHT > PAGE.height - MARGIN.bottom) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(140);
      doc.text(String(page), PAGE.width / 2, PAGE.height - 26, { align: 'center' });
      doc.setTextColor(INK);
      doc.addPage();
      page += 1;
      y = MARGIN.top;
    }

    const trebleTop = y;
    const bassTop = y + STAFF_HEIGHT + STAFF_GAP;

    drawStaff(doc, MARGIN.left, trebleTop, contentWidth);
    drawStaff(doc, MARGIN.left, bassTop, contentWidth);

    // Brace-ish bracket joining the two staves of the system.
    setInk(doc, 1.1);
    doc.line(MARGIN.left, trebleTop, MARGIN.left, bassTop + STAFF_HEIGHT);

    let cursor = MARGIN.left + SPACE * 0.8;
    drawTrebleClef(doc, cursor, trebleTop);
    drawBassClef(doc, cursor, bassTop);
    cursor += SPACE * 4.2;

    const kw = Math.max(
      drawKeySignature(doc, cursor, trebleTop, score.keyFifths, 'treble'),
      drawKeySignature(doc, cursor, bassTop, score.keyFifths, 'bass'),
    );
    cursor += kw;

    if (systemIndex === 0) {
      const tw = drawTimeSignature(doc, cursor + SPACE, trebleTop, score.timeSignature);
      drawTimeSignature(doc, cursor + SPACE, bassTop, score.timeSignature);
      cursor += tw;
    }

    const barsHere = Math.min(barsPerSystem, measures.length - m);
    const musicWidth = MARGIN.left + contentWidth - cursor;
    const barWidth = musicWidth / barsHere;

    for (let b = 0; b < barsHere; b++) {
      const measure = measures[m + b];
      const barX = cursor + b * barWidth;
      const noteAreaX = barX + SPACE * 1.6;
      const noteAreaW = barWidth - SPACE * 2.8;

      setInk(doc, b === barsHere - 1 ? 1.1 : 0.7);
      const barLineX = barX + barWidth;
      doc.line(barLineX, trebleTop, barLineX, trebleTop + STAFF_HEIGHT);
      doc.line(barLineX, bassTop, barLineX, bassTop + STAFF_HEIGHT);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(150);
      doc.text(String(measure.index + 1), barX + 1, trebleTop - 5);
      doc.setTextColor(INK);

      for (const staff of ['treble', 'bass'] as const) {
        const staffTop = staff === 'treble' ? trebleTop : bassTop;
        const bottomStep = staff === 'treble' ? TREBLE_BOTTOM_STEP : BASS_BOTTOM_STEP;
        const staffBottom = staffTop + STAFF_HEIGHT;
        const notes = staff === 'treble' ? measure.treble : measure.bass;

        if (notes.length === 0) {
          if (staff === 'treble' && measure.treble.length === 0 && measure.bass.length === 0) {
            drawWholeRest(doc, barX + barWidth / 2, staffTop);
          }
          continue;
        }

        const placed: PlacedNote[] = notes.map((laid) => {
          const beatInBar = Math.max(0, Math.min(beatsPerBar, laid.note.start - measure.startBeat));
          return {
            laid,
            x: noteAreaX + (beatInBar / beatsPerBar) * noteAreaW,
            y: staffBottom - laid.offset * (SPACE / 2),
          };
        });

        // Chords = notes sharing an onset; they share one stem.
        const chords: PlacedNote[][] = [];
        for (const p of placed) {
          const last = chords[chords.length - 1];
          if (last && Math.abs(last[0].laid.note.start - p.laid.note.start) < 1e-6) last.push(p);
          else chords.push([p]);
        }

        const avgOffset =
          notes.reduce((acc, n) => acc + n.offset, 0) / Math.max(1, notes.length);
        const stemUp = avgOffset < 4;

        const groups = beamGroups(notes, beatsPerBar);
        const beamed = new Set<number>();
        for (const [from, to] of groups) for (let i = from; i <= to; i++) beamed.add(i);

        for (const chord of chords) {
          const anyBeamed = chord.some((p) => beamed.has(notes.indexOf(p.laid)));
          drawNoteHeads(doc, staffTop, chord, stemUp, !anyBeamed);
        }

        const beamRuns: PlacedNote[][] = groups.map(([from, to]) => {
          const run: PlacedNote[] = [];
          for (let i = from; i <= to; i++) {
            const p = placed.find((q) => q.laid === notes[i]);
            if (p) run.push(p);
          }
          return run;
        });
        drawBeam(doc, beamRuns, stemUp);
      }
    }

    y += SYSTEM_HEIGHT;
    systemIndex += 1;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(140);
  doc.text(String(page), PAGE.width / 2, PAGE.height - 26, { align: 'center' });

  if (opts.appendix && opts.appendix.length > 0) {
    doc.addPage();
    let ay = MARGIN.top;
    doc.setTextColor(INK);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('Numeric appendix', MARGIN.left, ay);
    ay += 10;
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(110);
    doc.text(
      'The parameter vectors this rendering was produced from. Edit them in the app to re-derive the score.',
      MARGIN.left,
      ay + 8,
    );
    ay += 30;

    for (const section of opts.appendix) {
      if (ay > PAGE.height - MARGIN.bottom - 60) {
        doc.addPage();
        ay = MARGIN.top;
      }
      doc.setTextColor(INK);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text(section.title, MARGIN.left, ay);
      ay += 14;
      doc.setFont('courier', 'normal');
      doc.setFontSize(8.5);
      for (const [k, v] of section.rows) {
        if (ay > PAGE.height - MARGIN.bottom) {
          doc.addPage();
          ay = MARGIN.top;
        }
        doc.setTextColor(90);
        doc.text(k, MARGIN.left + 6, ay);
        doc.setTextColor(INK);
        doc.text(v, MARGIN.left + 190, ay);
        ay += 11;
      }
      ay += 12;
    }
  }

  return doc;
}

export function scorePdfBytes(score: Score, opts: PdfOptions = {}): Uint8Array {
  const doc = renderScorePdf(score, opts);
  return new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
}

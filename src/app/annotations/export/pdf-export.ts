import {
  BlendMode,
  LineCapStyle,
  type PDFContext,
  PDFDocument,
  type PDFFont,
  PDFHexString,
  type PDFOperator,
  type PDFPage,
  type PDFRef,
  PDFString,
  StandardFonts,
  appendBezierCurve,
  beginText,
  closePath,
  endText,
  fill,
  lineTo,
  moveTo,
  moveText,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setCharacterSpacing,
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setLineWidth,
  setStrokingRgbColor,
  showText,
  stroke as strokeOp,
} from 'pdf-lib';
import type { Annotation, InkAnnotation, PdfRect, ShapeAnnotation } from '../../core/models';
import { hexToUnitRgb, inkHex, markerHex } from '../annotation-colors';
import { STAMP_LABELS, STICKY_SIZE, TEXTBOX_PADDING, annotationBounds, arrowHeadPath, normRect, penOutline, polylinePath, wavePath, wrapLines } from '../geometry';

export type PdfExportMode = 'annotations' | 'flatten';

export class EncryptedPdfError extends Error {
  constructor() {
    super('Password-protected PDFs cannot be rewritten in the browser.');
    this.name = 'EncryptedPdfError';
  }
}

const AUTHOR = 'Folio';
const unit = (hex: string): [number, number, number] => hexToUnitRgb(hex);
const color = (hex: string): ReturnType<typeof rgb> => rgb(...unit(hex));

/**
 * Write annotations into a copy of the PDF: as real PDF annotations that other
 * readers can edit, or flattened into the page content.
 */
export async function exportAnnotatedPdf(bytes: Uint8Array, annotations: readonly Annotation[], mode: PdfExportMode): Promise<Uint8Array> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (error instanceof Error && /encrypt/i.test(error.message)) throw new EncryptedPdfError();
    throw error;
  }
  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  const pages = doc.getPages();
  for (const a of annotations) {
    const page = pages[a.page - 1];
    if (!page) continue;
    if (mode === 'flatten') flatten(page, a, fonts);
    else page.node.addAnnot(annotationDict(doc.context, a, fonts));
  }
  return doc.save();
}

// ─── real annotations ────────────────────────────────────────────────────────

function annotationDict(ctx: PDFContext, a: Annotation, fonts: { regular: PDFFont; bold: PDFFont }): PDFRef {
  const base = {
    Type: 'Annot',
    Rect: [...normRect(annotationBounds(a))],
    NM: PDFHexString.fromText(a.id),
    T: PDFHexString.fromText(AUTHOR),
    M: PDFString.fromDate(new Date(a.updatedAt)),
    F: 4,
    CA: a.opacity,
  };
  const contents = (text: string): { Contents?: PDFHexString } => (text ? { Contents: PDFHexString.fromText(text) } : {});
  switch (a.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly': {
      const subtype = { highlight: 'Highlight', underline: 'Underline', strikeout: 'StrikeOut', squiggly: 'Squiggly' }[a.type];
      const quads = a.rects.flatMap((r) => {
        const [x1, y1, x2, y2] = normRect(r);
        return [x1, y2, x2, y2, x1, y1, x2, y1];
      });
      return ctx.register(
        ctx.obj({
          ...base,
          Subtype: subtype,
          QuadPoints: quads,
          C: unit(a.type === 'highlight' ? markerHex(a.color) : inkHex(a.color)),
          ...contents(a.comment || ''),
          ...(a.text ? { Subj: PDFHexString.fromText(a.text.slice(0, 500)) } : {}),
        }),
      );
    }
    case 'ink':
      return ctx.register(
        ctx.obj({
          ...base,
          Subtype: 'Ink',
          InkList: a.strokes.map((s) => s.points.flatMap(([x, y]) => [round(x), round(y)])),
          BS: { W: a.width, S: 'S' },
          C: unit(a.tool === 'highlighter' ? markerHex(a.color) : inkHex(a.color)),
          CA: a.tool === 'highlighter' ? 0.5 * a.opacity : a.opacity,
          ...contents(a.comment),
        }),
      );
    case 'shape': {
      if (a.shape === 'line' || a.shape === 'arrow') {
        return ctx.register(
          ctx.obj({
            ...base,
            Subtype: 'Line',
            L: [...a.geometry],
            LE: ['None', a.shape === 'arrow' ? 'OpenArrow' : 'None'],
            BS: { W: a.strokeWidth, S: 'S' },
            C: unit(inkHex(a.color)),
            ...contents(a.comment),
          }),
        );
      }
      return ctx.register(
        ctx.obj({
          ...base,
          Subtype: a.shape === 'rect' ? 'Square' : 'Circle',
          BS: { W: a.strokeWidth, S: 'S' },
          C: unit(inkHex(a.color)),
          ...(a.fill ? { IC: unit(markerHex(a.fill)) } : {}),
          ...contents(a.comment),
        }),
      );
    }
    case 'area':
      return ctx.register(
        ctx.obj({
          ...base,
          Subtype: 'Square',
          BS: { W: 1, S: 'D', D: [4, 2] },
          C: unit(inkHex(a.color)),
          IC: unit(markerHex(a.color)),
          CA: 0.45 * a.opacity,
          ...contents(a.comment),
        }),
      );
    case 'sticky':
      return ctx.register(
        ctx.obj({
          ...base,
          Subtype: 'Text',
          Name: 'Comment',
          Open: false,
          C: unit(markerHex(a.color)),
          ...contents([a.text, a.comment].filter(Boolean).join('\n\n')),
        }),
      );
    case 'textbox': {
      const [x1, y1, x2, y2] = normRect(a.rect);
      const c = unit(inkHex(a.color));
      const font = fonts.regular;
      const lines = wrapLines(safeText(a.text, font), x2 - x1 - 2 * TEXTBOX_PADDING, (s) => font.widthOfTextAtSize(s, a.fontSize));
      const ops: PDFOperator[] = [pushGraphicsState(), setFillingRgbColor(...c), beginText(), setFontAndSize('Helv', a.fontSize)];
      const lineH = a.fontSize * 1.3;
      let y = y2 - y1 - TEXTBOX_PADDING - a.fontSize * 0.95;
      ops.push(moveText(TEXTBOX_PADDING, y));
      lines.forEach((line, i) => {
        if (i > 0) {
          ops.push(moveText(0, -lineH));
          y -= lineH;
        }
        if (y > -lineH) ops.push(showText(font.encodeText(line)));
      });
      ops.push(endText(), popGraphicsState());
      const ap = ctx.register(ctx.formXObject(ops, { BBox: [0, 0, x2 - x1, y2 - y1], Resources: { Font: { Helv: font.ref } } }));
      return ctx.register(
        ctx.obj({
          ...base,
          Subtype: 'FreeText',
          Contents: PDFHexString.fromText(a.text),
          DA: PDFString.of(`/Helv ${a.fontSize} Tf ${c.map(round).join(' ')} rg`),
          AP: { N: ap },
          ...(a.comment ? { RC: PDFHexString.fromText(a.comment) } : {}),
        }),
      );
    }
    case 'stamp': {
      const [x1, y1, x2, y2] = normRect(a.rect);
      const w = x2 - x1;
      const h = y2 - y1;
      const c = unit(inkHex(a.color));
      const font = fonts.bold;
      const label = STAMP_LABELS[a.stamp];
      const size = h * 0.42;
      const tracking = size * 0.08;
      const textW = font.widthOfTextAtSize(label, size) + tracking * (label.length - 1);
      const r = Math.min(h * 0.22, 6);
      const ops: PDFOperator[] = [
        pushGraphicsState(),
        setFillingRgbColor(...c),
        beginText(),
        setFontAndSize('HelvB', size),
        setCharacterSpacing(tracking),
        moveText((w - textW) / 2, h / 2 - size * 0.35),
        showText(font.encodeText(label)),
        endText(),
        popGraphicsState(),
      ];
      const ap = ctx.register(
        ctx.formXObject([...roundRectOps(w, h, r, c, unit(markerHex(a.color))), ...ops], {
          BBox: [0, 0, w, h],
          Resources: { Font: { HelvB: font.ref }, ExtGState: { GS0: { CA: 1, ca: 0.22 } } },
        }),
      );
      return ctx.register(
        ctx.obj({
          ...base,
          Subtype: 'Stamp',
          Name: label.charAt(0) + label.slice(1).toLowerCase(),
          AP: { N: ap },
          ...contents(a.comment),
        }),
      );
    }
  }
}

/** Rounded frame with a faint fill (stamp appearance). */
function roundRectOps(w: number, h: number, r: number, stroke: [number, number, number], fillRgb: [number, number, number]): PDFOperator[] {
  const path = (inset: number): PDFOperator[] => {
    const x = inset;
    const y = inset;
    const W = w - 2 * inset;
    const H = h - 2 * inset;
    const k = Math.min(r, W / 2, H / 2);
    const c = k * 0.5523;
    return [
      moveTo(x + k, y),
      lineTo(x + W - k, y),
      appendBezierCurve(x + W - k + c, y, x + W, y + k - c, x + W, y + k),
      lineTo(x + W, y + H - k),
      appendBezierCurve(x + W, y + H - k + c, x + W - k + c, y + H, x + W - k, y + H),
      lineTo(x + k, y + H),
      appendBezierCurve(x + k - c, y + H, x, y + H - k + c, x, y + H - k),
      lineTo(x, y + k),
      appendBezierCurve(x, y + k - c, x + k - c, y, x + k, y),
      closePath(),
    ];
  };
  return [
    pushGraphicsState(),
    setGraphicsState('GS0'),
    setFillingRgbColor(...fillRgb),
    ...path(0),
    fill(),
    popGraphicsState(),
    pushGraphicsState(),
    setLineWidth(2),
    setStrokingRgbColor(...stroke),
    ...path(1),
    strokeOp(),
    popGraphicsState(),
  ];
}

// ─── flattened ───────────────────────────────────────────────────────────────

/** pdf-lib's drawSvgPath flips y, so paths are built in (x, −y). */
const flip = (x: number, y: number): [number, number] => [x, -y];

function flatten(page: PDFPage, a: Annotation, fonts: { regular: PDFFont; bold: PDFFont }): void {
  const ink = color(inkHex(a.color));
  const marker = color(markerHex(a.color));
  switch (a.type) {
    case 'highlight':
      for (const r of a.rects) {
        const [x1, y1, x2, y2] = normRect(r);
        page.drawRectangle({ x: x1, y: y1, width: x2 - x1, height: y2 - y1, color: marker, opacity: 0.9 * a.opacity, blendMode: BlendMode.Multiply });
      }
      return;
    case 'underline':
    case 'strikeout':
      for (const r of a.rects) {
        const [x1, y1, x2, y2] = normRect(r);
        const h = y2 - y1;
        const th = Math.max(0.75, h * 0.075);
        const y = a.type === 'underline' ? y1 + th * 0.2 : y1 + h * 0.45 - th / 2;
        page.drawRectangle({ x: x1, y, width: x2 - x1, height: th, color: ink, opacity: a.opacity });
      }
      return;
    case 'squiggly':
      for (const r of a.rects) {
        const [x1, y1, x2, y2] = normRect(r);
        const h = y2 - y1;
        const amp = Math.max(0.6, h * 0.07);
        const d = wavePath(x1, x2, -(y1 + amp * 1.6), amp, Math.max(3, h * 0.34));
        page.drawSvgPath(d, { x: 0, y: 0, borderColor: ink, borderWidth: Math.max(0.7, h * 0.06), borderOpacity: a.opacity, borderLineCap: LineCapStyle.Round });
      }
      return;
    case 'ink':
      flattenInk(page, a);
      return;
    case 'shape':
      flattenShape(page, a);
      return;
    case 'area': {
      const [x1, y1, x2, y2] = normRect(a.rect);
      page.drawRectangle({ x: x1, y: y1, width: x2 - x1, height: y2 - y1, color: marker, opacity: 0.5 * a.opacity, blendMode: BlendMode.Multiply });
      page.drawRectangle({ x: x1, y: y1, width: x2 - x1, height: y2 - y1, borderColor: ink, borderWidth: 1, borderDashArray: [4, 2], borderOpacity: 0.85 });
      return;
    }
    case 'textbox': {
      const [x1, y1, x2, y2] = normRect(a.rect);
      const font = fonts.regular;
      const lines = wrapLines(safeText(a.text, font), x2 - x1 - 2 * TEXTBOX_PADDING, (s) => font.widthOfTextAtSize(s, a.fontSize));
      const lineH = a.fontSize * 1.3;
      lines.forEach((line, i) => {
        const y = y2 - TEXTBOX_PADDING - a.fontSize * 0.95 - i * lineH;
        if (y >= y1 - lineH * 0.2) page.drawText(line, { x: x1 + TEXTBOX_PADDING, y, size: a.fontSize, font, color: ink, opacity: a.opacity });
      });
      return;
    }
    case 'sticky': {
      const [x, y] = a.point;
      const s = STICKY_SIZE;
      page.drawRectangle({ x, y: y - s, width: s, height: s, color: marker, borderColor: ink, borderWidth: 1 });
      const font = fonts.regular;
      const text = safeText([a.text, a.comment].filter(Boolean).join(' — '), font);
      if (!text) return;
      // A printed sticky: the note text in a small box beside the icon.
      const size = 7.5;
      const maxW = 150;
      const lines = wrapLines(text, maxW, (t) => font.widthOfTextAtSize(t, size)).slice(0, 8);
      const w = Math.min(maxW, Math.max(...lines.map((l) => font.widthOfTextAtSize(l, size)))) + 8;
      const h = lines.length * size * 1.3 + 6;
      const bx = Math.min(x + s + 3, page.getWidth() - w - 4);
      page.drawRectangle({ x: bx, y: y - h, width: w, height: h, color: rgb(1, 0.98, 0.86), borderColor: ink, borderWidth: 0.5, opacity: 0.95 });
      lines.forEach((l, i) => page.drawText(l, { x: bx + 4, y: y - 4 - size - i * size * 1.3 + 1.5, size, font, color: rgb(0.15, 0.15, 0.15) }));
      return;
    }
    case 'stamp': {
      const [x1, y1, x2, y2] = normRect(a.rect);
      const w = x2 - x1;
      const h = y2 - y1;
      page.drawRectangle({ x: x1, y: y1, width: w, height: h, color: marker, opacity: 0.22 * a.opacity });
      page.drawRectangle({ x: x1 + 1, y: y1 + 1, width: w - 2, height: h - 2, borderColor: ink, borderWidth: 2, borderOpacity: a.opacity });
      const label = STAMP_LABELS[a.stamp];
      const size = h * 0.42;
      const tw = fonts.bold.widthOfTextAtSize(label, size);
      page.drawText(label, { x: x1 + (w - tw) / 2, y: y1 + h / 2 - size * 0.35, size, font: fonts.bold, color: ink, opacity: a.opacity });
      return;
    }
  }
}

function flattenInk(page: PDFPage, a: InkAnnotation): void {
  if (a.tool === 'highlighter') {
    for (const s of a.strokes) {
      const d = polylinePath(s.points.map(([x, y]) => flip(x, y)));
      page.drawSvgPath(d, {
        x: 0,
        y: 0,
        borderColor: color(markerHex(a.color)),
        borderWidth: a.width,
        borderOpacity: 0.75 * a.opacity,
        borderLineCap: LineCapStyle.Round,
        blendMode: BlendMode.Multiply,
      });
    }
    return;
  }
  for (const s of a.strokes) {
    const d = penOutline(s.points.map(([x, y, p]) => [...flip(x, y), p] as const), a.width);
    page.drawSvgPath(d, { x: 0, y: 0, color: color(inkHex(a.color)), opacity: a.opacity });
  }
}

function flattenShape(page: PDFPage, a: ShapeAnnotation): void {
  const ink = color(inkHex(a.color));
  const [x1, y1, x2, y2] = a.geometry;
  if (a.shape === 'line' || a.shape === 'arrow') {
    page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: a.strokeWidth, color: ink, opacity: a.opacity, lineCap: LineCapStyle.Round });
    if (a.shape === 'arrow') page.drawSvgPath(arrowHeadPath(flip(x1, y1), flip(x2, y2), a.strokeWidth), { x: 0, y: 0, color: ink, opacity: a.opacity });
    return;
  }
  const [rx1, ry1, rx2, ry2]: PdfRect = normRect(a.geometry);
  const fill = a.fill ? { color: color(markerHex(a.fill)), opacity: 0.35 } : {};
  if (a.shape === 'rect') {
    page.drawRectangle({ x: rx1, y: ry1, width: rx2 - rx1, height: ry2 - ry1, borderColor: ink, borderWidth: a.strokeWidth, borderOpacity: a.opacity, ...fill });
  } else {
    page.drawEllipse({
      x: (rx1 + rx2) / 2,
      y: (ry1 + ry2) / 2,
      xScale: (rx2 - rx1) / 2,
      yScale: (ry2 - ry1) / 2,
      borderColor: ink,
      borderWidth: a.strokeWidth,
      borderOpacity: a.opacity,
      ...fill,
    });
  }
}

/** Standard fonts cover WinAnsi only: replace anything they cannot encode. */
export function safeText(text: string, font: PDFFont): string {
  let out = '';
  for (const ch of text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/—/g, '-')) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += ch === '\n' ? '\n' : '?';
    }
  }
  return out;
}

const round = (n: number): number => Math.round(n * 1000) / 1000;


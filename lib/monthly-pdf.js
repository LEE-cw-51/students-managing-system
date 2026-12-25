import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Noto Sans KR (every Hangul syllable, the Hanja used in Korea, Latin), under the SIL Open Font License
// (assets/fonts/OFL.txt). It ships with the app: next.config.mjs adds it to the PDF route's files.
let cachedFont = null;

function loadKoreanFont() {
  if (cachedFont) return cachedFont;
  // The deployed app runs from the project root. The path is spelled out here, not built from a
  // variable, so that the build can see which single file is read.
  let file = path.join(process.cwd(), 'assets', 'fonts', 'NotoSansKR-Regular.otf');
  // Tests and scripts may run from another directory: the project is then found from this file.
  if (!fs.existsSync(file)) file = path.join(HERE, '..', 'assets', 'fonts', 'NotoSansKR-Regular.otf');
  cachedFont = fs.readFileSync(file);
  return cachedFont;
}

function writeLines(doc, text, opts) {
  const lines = String(text || '').split(/\r?\n/);
  lines.forEach((line) => {
    doc.text(line || ' ', opts);
  });
}

/**
 * @param {{ title: string, metaLines: string[], body: string }} input
 * @returns {Promise<Buffer>}
 */
export async function renderMonthlyReportPdf(input) {
  const font = loadKoreanFont();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    doc.registerFont('body', font);
    doc.font('body');

    doc.fontSize(18).text(input.title || '월간 학습 보고서', { align: 'center' });
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor('#555555');
    (input.metaLines || []).forEach((line) => {
      doc.text(line, { align: 'center' });
    });
    doc.moveDown(1);
    doc.fillColor('#000000').fontSize(11);
    writeLines(doc, input.body, { lineGap: 4 });

    doc.end();
  });
}

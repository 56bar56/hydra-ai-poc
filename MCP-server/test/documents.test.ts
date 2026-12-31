import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as docx from 'docx';
import ExcelJS from 'exceljs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import pptxgenModule from 'pptxgenjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { splitWords, toSearchText } from '../src/library/clean-text.ts';
import { extractFile } from '../src/library/extract/index.ts';
import { lineToText } from '../src/library/extract/visual-order.ts';
import { startApp, tempFolder, type HitsView, type TestApp } from './helpers/app.ts';
import { makePdf } from './helpers/pdf.ts';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name));

// The types of this package describe its CommonJS build.
const Presentation = pptxgenModule as unknown as typeof pptxgenModule.default;

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app.close());

const search = async (query: string, fileId: string): Promise<HitsView['results']> =>
  (await app.tool('search_files', { query, limit: 20 })).data.results.filter(
    (hit: { file_id: string }) => hit.file_id === fileId,
  );

describe('PDF', () => {
  it.each(['hebrew-edge.pdf', 'hebrew-word.pdf'])(
    'reads mixed Hebrew lines in the right order from %s',
    async (name) => {
      const file = await app.addUpload(name, fixture(name));
      expect(file).toMatchObject({ status: 'ready', type: 'pdf', warnings: [] });
      const text = await app.readAll(file.id);
      for (const line of [
        'והנוהל החדש נכנס לתוקף בתאריך 15.03.2026 לכל עובדי החברה.',
        'יש לפנות אל Dana Levi במייל dana@example.com עד השעה 17:30.',
        'מספר הנוהל הוא HR-2041 (גרסה 3), והתקציב הוא 12,500 ש"ח.',
        'כל עובד זכאי ל-18 ימי חופשה בשנה.',
        // In the second file the text of two cells nearly touches, so it is not taken for a table.
        name === 'hebrew-edge.pdf' ? '| שנה ראשונה | 12 |' : 'שנה ראשונה 12',
        'שָׁלוֹם עוֹלָם',
        'The Hebrew word נוהל means procedure.',
      ]) {
        expect(text).toContain(line);
      }
    },
  );

  it('gives the right page', async () => {
    const pages = [
      'The first page is about apples',
      'The second page is about bananas',
      { draw: '100 100 300 300 re f' },
      'Oranges at the end',
    ];
    const file = await app.addUpload('fruit.pdf', makePdf(pages));
    const [best] = await search('bananas', file.id);
    expect(best!.location).toEqual({ kind: 'page', label: 'page 2', page: 2 });
    expect((await search('oranges', file.id))[0]!.location.label).toBe('page 4');
    expect(file.warnings).toEqual(['OCR found no text in 1 image(s).']);
  });

  it('explains scanned, damaged and protected files', async () => {
    const scanned = await app.addUpload('scan.pdf', makePdf(['', '']));
    expect(scanned.error).toMatchObject({
      code: 'NO_TEXT_FOUND',
      message: expect.stringContaining('scanned'),
    });
    const damaged = await app.addUpload('bad.pdf', '%PDF-1.7\nnot really');
    expect(damaged.error).toMatchObject({
      code: 'EXTRACTION_FAILED',
      message: expect.stringContaining('damaged'),
    });
    const locked = await app.addUpload('locked.pdf', makePdf(['secret'], { password: true }));
    expect(locked.error).toMatchObject({
      code: 'PASSWORD_PROTECTED',
      message: expect.stringContaining('password'),
    });
  });

  it('keeps answering while a large file is read, and stops after the time limit', async () => {
    const large = makePdf(
      Array.from({ length: 3000 }, (_, i) => `Page number ${i + 1} ${'with words '.repeat(8)}`),
    );
    const { body } = await app.upload('large.pdf', large);
    let slowest = 0;
    let polls = 0;
    for (let status = 'processing'; status === 'processing'; polls++) {
      const start = performance.now();
      status = (await app.api(`/api/files/${body.file.id}`)).body.status;
      slowest = Math.max(slowest, performance.now() - start);
    }
    expect(polls).toBeGreaterThan(5);
    // Generous for a busy container; a blocked server would wait for the whole extraction.
    expect(slowest).toBeLessThan(2000);
    expect((await search('3000', body.file.id))[0]!.location.label).toBe('page 3000');

    const folder = await tempFolder();
    try {
      const path = join(folder.path, 'large.pdf');
      await writeFile(path, large);
      const reading = extractFile(path, 'pdf', new AbortController().signal, {
        timeLimitMs: 1,
        ocrEnabled: false,
      });
      await expect(reading).rejects.toMatchObject({ code: 'EXTRACTION_FAILED', message: /too long/ });
    } finally {
      await folder.remove();
    }
  });

  it('skips text that a solid box hides', async () => {
    const line = (x: number, text: string) => `BT /F1 12 Tf ${x} 700 Td (${text}) Tj ET`;
    const box = '1 1 1 rg 60 690 300 30 re f 0 0 0 rg';
    const pages = [
      { draw: `${line(72, 'Old words')} ${box} ${line(90, 'New words')}` },
      { draw: `${box} ${line(72, 'On top of a box')}` },
      { draw: `${line(72, 'Inside a frame')} 60 690 300 30 re S` },
      { draw: `${line(72, 'Beside a box')} 1 1 1 rg 60 600 300 30 re f` },
      { draw: `${line(72, 'Under a clipped box')} q 60 600 300 30 re W n ${box} Q` },
    ];
    const file = await app.addUpload('covered.pdf', makePdf(pages));
    expect(await app.readAll(file.id)).toBe(
      'New words\n\nOn top of a box\n\nInside a frame\n\nBeside a box\n\nUnder a clipped box\n\n',
    );
  });

  it('keeps text that is under a shape but still visible, or that is not printed again', async () => {
    const line = (y: number, text: string, more = '') => `BT /F1 12 Tf ${more} 72 ${y} Td (${text}) Tj ET`;
    const box = '1 1 1 rg 60 690 300 30 re f 0 0 0 rg';
    const pages = [
      { draw: `${line(700, 'Struck out')} 60 703 300 0.6 re f ${line(650, 'Later')}` },
      { draw: `${line(700, 'Struck out')} 60 702 300 1.5 re f ${line(702, '.')}` },
      { draw: `${line(700, 'Not printed again')} ${box}` },
      { draw: `${line(700, 'Beside new text')} ${box} BT /F1 12 Tf 250 700 Td (New) Tj ET` },
      { draw: `${line(700, 'Text of a scan', '3 Tr')} ${box} ${line(702, '.', '0 Tr')}` },
    ];
    const file = await app.addUpload('visible.pdf', makePdf(pages));
    const text = await app.readAll(file.id);
    expect(text).toMatch(/^Struck out\n+Later\n/);
    expect(text.replaceAll('.', '').match(/Struck out/g)).toHaveLength(2);
    expect(text).toContain('Not printed again');
    expect(text).toContain('Beside new text');
    expect(text.replaceAll('.', '')).toContain('Text of a scan');
  });

  it('changes only raised numbers that touch the text before them', async () => {
    const show = (size: number, rise: number, text: string) => `/F1 ${size} Tf ${rise} Ts (${text}) Tj`;
    const page = (...parts: string[]) => ({ draw: `BT 72 700 Td ${parts.join(' ')} ET` });
    const pages = [
      page(show(12, 0, 'Law of 1968'), show(7, 4, '27,28')),
      page(show(12, 0, 'Law of 1968'), show(7, 4, '27, 28')),
      page(show(24, 0, 'Year '), show(12, 5, '2024 1500')),
      page(show(24, 0, 'Title '), show(12, 0, 'of 1968'), show(7, 4, '27')),
      page(show(12, 0, 'Table'), show(7, 4, '\\(1\\)')),
    ];
    const file = await app.addUpload('raised.pdf', makePdf(pages));
    expect((await app.readAll(file.id)).trim().split(/\n+/)).toEqual([
      'Law of 1968²⁷,²⁸',
      expect.stringMatching(/^Law of 1968²⁷, ?²⁸$/),
      'Year 2024 1500',
      'Title of 1968²⁷',
      'Table(1)',
    ]);
  });

  it('keeps the spaces between slanted words', async () => {
    // Letters that are slanted this much reach over the gap to the next word.
    const slanted = (slant: number, y: number) =>
      `BT /F1 12 Tf 1 0 ${slant} 1 72 ${y} Tm [(If the seller) -200 (proves it)] TJ ET`;
    const draw = [slanted(0.25, 700), slanted(-0.25, 600)].join(' ');
    const file = await app.addUpload('slanted.pdf', makePdf([{ draw }]));
    expect((await app.readAll(file.id)).trim()).toBe('If the seller proves it\n\nIf the seller proves it');
  });

  it('reads sideways text, such as the labels of a chart', async () => {
    const draw = [
      'BT /F1 12 Tf 72 700 Td (Prices by month) Tj ET',
      'BT /F1 6 Tf 0 1 -1 0 100 500 Tm (January 2023) Tj ET',
      'BT /F1 6 Tf 0 1 -1 0 108 500 Tm (February) Tj ET',
      'BT /F1 6 Tf 0 -1 1 0 300 560 Tm (In percent) Tj ET',
      'BT /F1 12 Tf 72 400 Td (Source: the bank) Tj ET',
    ].join(' ');
    const file = await app.addUpload('chart.pdf', makePdf([{ draw }]));
    expect((await app.readAll(file.id)).trim().split(/\n+/)).toEqual([
      'Prices by month',
      'Source: the bank',
      'January 2023',
      'February',
      'In percent',
    ]);
  });

  it('does not mix a line with the text of a button on top of it', async () => {
    const at = (x: number, y: number, text: string) => `BT /F1 12 Tf ${x} ${y} Td (${text}) Tj ET`;
    const draw = [
      at(72, 100, 'The buyer keeps every right'),
      at(72, 400, 'A line with a'),
      at(180, 400, 'word'),
      at(146, 400, 'bold'), // drawn later, in the gap that was left for it
      at(100, 97, 'Get a price'),
      at(72, 200, 'The seller must answer in time'),
      at(100, 197, 'Call us now'), // directly after the line that it covers
    ].join(' ');
    const file = await app.addUpload('button.pdf', makePdf([{ draw }]));
    expect((await app.readAll(file.id)).trim().split(/\n+/)).toEqual([
      'The buyer keeps every right',
      'A line with a bold word',
      'Get a price',
      'The seller must answer in time',
      'Call us now',
    ]);
  });

  it('reads text that is drawn twice only once', async () => {
    const at = (x: number, y: number, text: string) => `BT /F1 12 Tf ${x} ${y} Td (${text}) Tj ET`;
    const draw = [
      at(72, 700, 'Year 2024'),
      at(72, 600, '12'),
      at(72, 500, '7'),
      at(72, 400, 'A Bold book'),
      at(98.7, 700.8, '2024'), // a little beside the first one, as a shadow
      at(74.5, 601, '12'),
      at(74.5, 501, '7'),
      at(83.8, 400, 'Bold'),
    ].join(' ');
    const file = await app.addUpload('twice.pdf', makePdf([{ draw }]));
    expect((await app.readAll(file.id)).trim().split(/\n+/)).toEqual(['Year 2024', '12', '7', 'A Bold book']);
  });

  it('keeps accents that are drawn after their letters, a little higher', async () => {
    const accents = [80, 87, 93].map((x) => `BT /F2 12 Tf ${x} 701 Td (~) Tj ET`);
    const draw = ['BT /F1 12 Tf 72 700 Td (resume) Tj ET', ...accents].join(' ');
    const file = await app.addUpload('accents.pdf', makePdf([{ draw }]));
    expect((await app.readAll(file.id)).match(/\u0301|[éśú]/g)).toHaveLength(3);
  });

  it('keeps the order of numbers on a page without words in an English document', async () => {
    const file = await app.addUpload('numbers.pdf', makePdf(['Sales by year', '2023 2024 2025']));
    expect(await app.readAll(file.id)).toContain('2023 2024 2025');
  });

  it('keeps a small raised number apart from the number before it', async () => {
    const draw = (raised: string, after = '') =>
      `BT /F1 12 Tf 72 700 Td (Law of 1968) Tj /F1 7 Tf 4 Ts (${raised}) Tj /F1 12 Tf 0 Ts (${after}) Tj ET`;
    const pages = [{ draw: draw('27', ', page 3') }, { draw: draw('th') }];
    const file = await app.addUpload('footnote.pdf', makePdf(pages));
    expect(await app.readAll(file.id)).toBe('Law of 1968²⁷, page 3\n\nLaw of 1968th\n\n');
    // Word search sees two numbers too.
    expect(splitWords(toSearchText('Law of 1968²⁷'))).toEqual(['law', 'of', '1968', '27']);
    expect(splitWords(toSearchText('חוק²⁷ ²⁷1968 5 m²'))).toEqual(['חוק', '27', '27', '1968', '5', 'm2']);
  });

  it('rebuilds reading order from letter positions', () => {
    const draw = (visual: string) => [...visual].map((char, i) => ({ char, left: i * 5, right: i * 5 + 5 }));
    const read = (visual: string) => lineToText(draw(visual), 10, true);
    const reversed = (text: string) => [...text].reverse().join('');
    expect(read(`2026-03-15 ${reversed('בתאריך')}`)).toBe('בתאריך 2026-03-15');
    // English and numbers in brackets.
    expect(read(`(AAA) 0.08 :${reversed('שווייץ')}`)).toBe('שווייץ: 0.08 (AAA)');
    expect(read(`)AAA( 0.08 :${reversed('שווייץ')}`)).toBe('שווייץ: 0.08 (AAA)');
    expect(read(`(AAA( 0.08 :${reversed('שווייץ')}`)).toBe('שווייץ: 0.08 (AAA)');
    expect(read(`(Stress Scale) DASS ${reversed('מדד')}`)).toBe('מדד DASS (Stress Scale)');
    expect(read(`${reversed('כלי')} ,(Anxiety and Stress Scale)`)).toBe('(Anxiety and Stress Scale), כלי');
    expect(read(`Smith (2020) ${reversed('לפי')}`)).toBe('לפי Smith (2020)');
    expect(read(`Smith )2020( ${reversed('לפי')}`)).toBe('לפי Smith (2020)');
    expect(read('The Journal, 29)3(, 3–30.')).toBe('The Journal, 29(3), 3–30.');
    for (const line of [
      '$(this).find(',
      'foo(a).bar(b,',
      'log(x)+log(',
      '(Smith, 2020),(Jones',
      'y).find(',
    ]) {
      expect(lineToText(draw(line), 10, false)).toBe(line);
    }
    expect(read(`(Smith (2020)) ${reversed('לפי')}`)).toBe('לפי (Smith (2020))');
    for (const english of ['(Smith (2020), p. 5)', '(see Smith (2020) and Jones)', '(f(x) = 5)']) {
      expect(read(`${english} ${reversed('לפי')}`)).toBe(`לפי ${english}`);
    }
    expect(read('above) and (below')).toBe('above) and (below'); // two sentences that go on in other lines
    // A row with only numbers has the same order as the Hebrew rows of its table, so a value keeps its year.
    expect(read('2025 2024 2023')).toBe('2023 2024 2025');
    expect(read('(0.103) -1.43*** 02-567-1818')).toBe('02-567-1818 -1.43*** (0.103)');
    expect(lineToText(draw('2025 2024 2023'), 10, false)).toBe('2025 2024 2023');
    // The sign and the stars of a number in a table stay on their side.
    expect(read(`-7.1 2,921 ${reversed('לוד')}`)).toBe('לוד 2,921 -7.1');
    expect(read(`-0.73*** 0.07* −5% ${reversed('כרייה')}`)).toBe('כרייה −5% 0.07* -0.73***');
    // Here the sign belongs to the text.
    expect(read(`2025 -2023 ${reversed('שנים')}`)).toBe('שנים 2023- 2025'); // a range over two lines
    expect(read(`−2010 45 ${reversed('לפי')}`)).toBe('לפי 45 −2010');
    expect(read(`(-2015) ${reversed('לפי')}`)).toBe('לפי (-2015)');
    expect(read('2 + 3 = 5')).toBe('2 + 3 = 5');
    expect(read(`${reversed('ימים')} 18-${reversed('ל')}`)).toBe('ל-18 ימים');
    expect(read(`${reversed('ג')}-5 ${reversed('סעיף')}`)).toBe('סעיף 5-ג');
    expect(read(`5555* ${reversed('חייגו')}`)).toBe('חייגו *5555');
    expect(read(`5%–4% ${reversed('סביב')}`)).toBe('סביב 4%–5%');
    expect(read(`20 - 10 ${reversed('גיל')}`)).toBe('גיל 10 - 20');
    expect(read(`.12.5% ${reversed('עלה ב')}`)).toBe('עלה ב 12.5%.');
    expect(read(`${reversed('שנים')} 7 ${reversed('עד')} 5 ${reversed('בין')}`)).toBe('בין 5 עד 7 שנים');
    expect(read(`Windows 11 ${reversed('מערכת')}`)).toBe('מערכת Windows 11');
    // Some programs store brackets as they look and some as they were typed.
    expect(read(`(${reversed('סוף')})`)).toBe('(סוף)');
    expect(read(`)${reversed('סוף')}(`)).toBe('(סוף)');
    // Some use both ways in one line, so the text around each bracket decides.
    expect(read(`(21.9%) ${reversed('ובצפון')} ,)26.0%( ${reversed('במרכז')}`)).toBe(
      'במרכז (26.0%), ובצפון (21.9%)',
    );
    expect(read(`)14-83 ${reversed('טווח')} ;35 ${reversed('חציון')})`)).toBe('(חציון 35; טווח 14-83)');
    expect(read(`)${reversed('ג')}(-${reversed('ו')} )${reversed('א')})4 ${reversed('סעיף')}`)).toBe(
      'סעיף 4(א) ו-(ג)',
    );
    expect(read(`(2)(${reversed('א')})4 ${reversed('סעיף')}`)).toBe('סעיף 4(א)(2)');
    expect(read(`(2()${reversed('א')})4 ${reversed('סעיף')}`)).toBe('סעיף 4(א)(2)');
    expect(read(`()main ${reversed('הפונקציה')}`)).toBe('הפונקציה main()');
    expect(read(')16%(')).toBe('(16%)');
    // Lines that were right stay as they are.
    expect(read(`.("${reversed('כביסה')} / ${reversed('שירות')}" ,"(${reversed('אורחים')})`)).toBe(
      '(אורחים)", "שירות / כביסה").',
    );
    expect(read(')')).toBe(')');
    expect(read(`${reversed('להלן')} () ${reversed('ראה')}`)).toBe('ראה () להלן');
    expect(read(`,\u200f(${reversed('חוקר')})`)).toBe('(חוקר)\u200f,');
    expect(read(`${reversed('שדה')}) ${reversed('ומזהה')} )...P02) ${reversed('הזוג')}`)).toBe(
      'הזוג (P02...) ומזהה (שדה',
    );
    expect(read(`${reversed('א')})4 ${reversed('סעיף')} ${reversed('ראה')})`)).toBe('(ראה סעיף 4(א');
    for (const code of [
      '()',
      'f(1) ()',
      '})();',
      'main() {',
      '} else {',
      'if (foo(bar) {',
      'print(f(x',
      'author={Hatam,',
    ]) {
      expect(read(code)).toBe(code);
    }
    const many = `${reversed('א')}(`.repeat(2000);
    const start = performance.now();
    read(many);
    expect(performance.now() - start).toBeLessThan(500);
    // A bracket whose pair is on another line stays as it is.
    expect(read(`(${reversed('ג')}) ${reversed('או')} (${reversed('סוף')}`)).toBe('סוף) או (ג)');
    // A raised number is a footnote of what comes before it, or a power.
    expect(read(`²⁷1968 ${reversed('משנת')}`)).toBe('משנת 1968²⁷');
    expect(read(`²⁷,²⁸1968 ${reversed('משנת')}`)).toBe('משנת 1968²⁷,²⁸');
    // The rest of a sentence, on its own line.
    expect(['²⁷1968', '²⁷1,968', '²⁷12.5', '.²⁷1965-1968'].map(read)).toEqual([
      '1968²⁷',
      '1,968²⁷',
      '12.5²⁷',
      '1965-1968²⁷.',
    ]);
    expect(read(`10⁶ ${reversed('בערך')}`)).toBe('בערך 10⁶');
    expect(read('Plain English (v2)')).toBe('Plain English (v2)');
  });
});

describe('Word', () => {
  it('reads headings, tables and mixed text', async () => {
    const { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun } = docx;
    const cell = (text: string) => new TableCell({ children: [new Paragraph(text)] });
    const row = (...texts: string[]) => new TableRow({ children: texts.map(cell) });
    const data = await Packer.toBuffer(
      new Document({
        sections: [
          {
            children: [
              new Paragraph({ text: 'נוהל חופשות', heading: HeadingLevel.HEADING_1 }),
              new Paragraph({
                children: [new TextRun('כל עובד זכאי ל-18 '), new TextRun({ text: 'days', bold: true })],
              }),
              new Paragraph({ text: 'Approval', heading: HeadingLevel.HEADING_2 }),
              new Paragraph('The direct manager approves it.'),
              new Table({ rows: [row('ותק', 'ימים'), row('שנה ראשונה', '12')] }),
              new Paragraph({ text: 'Travel', heading: HeadingLevel.HEADING_1 }),
              new Paragraph('Book flights early.'),
            ],
          },
        ],
      }),
    );
    const file = await app.addUpload('policy.docx', new Uint8Array(data));
    expect(file).toMatchObject({ status: 'ready', type: 'docx' });
    expect(await app.readAll(file.id)).toBe(
      'נוהל חופשות\nכל עובד זכאי ל-18 days\nApproval\nThe direct manager approves it.\n|  |  |\n|---|---|\n| ותק | ימים |\n| שנה ראשונה | 12 |\n\nTravel\nBook flights early.\n',
    );
    expect((await search('manager', file.id))[0]!.location).toEqual({
      kind: 'section',
      label: 'נוהל חופשות > Approval > paragraphs 3-6',
      headings: ['נוהל חופשות', 'Approval'],
      from_paragraph: 3,
      to_paragraph: 6,
    });
    expect((await search('flights', file.id))[0]!.location.label).toBe('Travel > paragraphs 7-8');
  });

  it('reads a file saved by Word itself', async () => {
    const file = await app.addUpload('real.docx', fixture('hebrew-word.docx'));
    const text = await app.readAll(file.id);
    expect(text).toContain('מספר הנוהל הוא HR-2041 (גרסה 3), והתקציב הוא 12,500 ש"ח.');
    expect(text).toContain('שנה ראשונה | 12');
    expect((await search('זכאי', file.id))[0]!.location.label).toContain('חופשה שנתית');
  });

  it('reads titles, headers, joined cells and columns from right to left', async () => {
    const cell = (text: string, settings = '') =>
      `<w:tc><w:tcPr>${settings}</w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
    const row = (cells: string, settings = '') => `<w:tr><w:trPr>${settings}</w:trPr>${cells}</w:tr>`;
    const xml = `<w:document xmlns:w="w"><w:body>
      <w:tbl><w:tblPr><w:bidiVisual/></w:tblPr>
      ${row(cell('Prices', '<w:gridSpan w:val="3"/>'), '<w:tblHeader/>')}
      ${row(cell('Plan') + cell('A|B') + cell('Note'), '<w:tblHeader/>')}
      ${row(cell('Both', '<w:gridSpan w:val="2"/>') + cell('x'))}
      ${row(cell('Late'), '<w:gridBefore w:val="2"/><w:trPrChange><w:trPr><w:gridBefore w:val="1"/></w:trPr></w:trPrChange>')}</w:tbl>
      <w:p/><w:tbl>${row(cell('one') + cell('two'))}</w:tbl>
      <w:tbl>${row(cell('Only a frame'))}${row(`<w:tc><w:tbl>${row(cell('in') + cell('side'))}</w:tbl><w:p/></w:tc>`)}</w:tbl>
      </w:body></w:document>`;
    const file = await app.addUpload('tables.docx', zipSync({ 'word/document.xml': strToU8(xml) }));
    expect(await app.readAll(file.id)).toBe(
      'Prices\n| Plan | A\\|B | Note |\n|---|---|---|\n| Both |  | x |\n|  |  | Late |\n\n' +
        '|  |  |\n|---|---|\n| one | two |\n\nOnly a frame\nin | side\n',
    );
    // The signs of a table are not in the way of a search.
    expect(await search('A|B', file.id)).toHaveLength(1);
  });

  it('reads text boxes once and skips deleted text', async () => {
    const xml = `<w:document xmlns:w="w" xmlns:mc="mc"><w:body>
      <w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>Body</w:t><w:tab/><w:t>text</w:t></w:r></w:p>
      <w:p><w:r><mc:AlternateContent><mc:Choice><w:p><w:r><w:t>In a box</w:t></w:r></w:p></mc:Choice>
        <mc:Fallback><w:p><w:r><w:t>In a box</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent></w:r></w:p>
      <w:p><w:del><w:r><w:delText>removed</w:delText></w:r></w:del><w:moveFrom><w:r><w:t>moved</w:t></w:r></w:moveFrom></w:p>
    </w:body></w:document>`;
    const file = await app.addUpload('box.docx', zipSync({ 'word/document.xml': strToU8(xml) }));
    expect(await app.readAll(file.id)).toBe('Body\ttext\nIn a box\n');
  });

  it('explains damaged, disguised and oversized files', async () => {
    const good = Buffer.from(fixture('hebrew-word.docx'));
    const cut = await app.addUpload('cut.docx', good.subarray(0, 5000));
    expect(cut.error).toMatchObject({
      code: 'EXTRACTION_FAILED',
      message: expect.stringContaining('damaged'),
    });
    const otherZip = await app.addUpload('zip.docx', zipSync({ 'a.txt': strToU8('hello') }));
    expect(otherZip.error?.code).toBe('EXTRACTION_FAILED');
    const oldOffice = await app.addUpload(
      'old.docx',
      new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    );
    expect(oldOffice.error).toMatchObject({
      code: 'EXTRACTION_FAILED',
      message: expect.stringContaining('old Office'),
    });

    const entry = `<w:document xmlns:w="w"><w:p><w:r><w:t>${'x'.repeat(100_000)}</w:t></w:r></w:p></w:document>`;
    const claim = (size: number) => {
      const zip = Buffer.from(zipSync({ 'word/document.xml': strToU8(entry) }));
      zip.writeUInt32LE(size, zip.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24);
      return zip;
    };
    const huge = await app.addUpload('huge.docx', claim(600 * 1024 * 1024));
    expect(huge.error).toMatchObject({
      code: 'EXTRACTION_FAILED',
      message: expect.stringContaining('500 MB'),
    });
    // A file that unpacks to more than it says is stopped too.
    const liar = await app.addUpload('liar.docx', claim(10));
    expect(liar.error?.code).toBe('EXTRACTION_FAILED');
  });
});

describe('Excel', () => {
  const toFile = async (build: (book: ExcelJS.Workbook) => void) => {
    const book = new ExcelJS.Workbook();
    build(book);
    return new Uint8Array(await book.xlsx.writeBuffer());
  };

  it('reads Hebrew sheets, dates and formulas, and repeats the header', async () => {
    const data = await toFile((book) => {
      const sheet = book.addWorksheet('עובדים 2026');
      sheet.addRow(['שם', 'Start', 'Salary', 'Bonus']);
      for (let i = 1; i <= 300; i++) {
        const cells = sheet.addRow([`עובד מספר ${i}`, new Date(Date.UTC(2026, 0, i)), 1000 + i]);
        cells.getCell(2).numFmt = 'dd/mm/yyyy';
        cells.getCell(4).value = { formula: `C${i + 1}*2`, result: (1000 + i) * 2 };
      }
      book.addWorksheet('Other').addRow(['nothing much']);
    });
    const file = await app.addUpload('staff.xlsx', data);
    expect(file).toMatchObject({ status: 'ready', warnings: [] });
    const text = await app.readAll(file.id);
    expect(text).toContain('| עובד מספר 32 | 2026-02-01 | 1032 | 2064 |\n');

    const [hit] = await search('2600', file.id);
    expect(hit!.text).toMatch(/^\| שם \| Start \| Salary \| Bonus \|\n\|---\|---\|---\|---\|\n\| עובד/);
    expect(hit!.text).toContain('עובד מספר 300');
    expect(hit!.location).toMatchObject({ kind: 'sheet', sheet: 'עובדים 2026', to_row: 301 });
    expect((await search('nothing', file.id))[0]!.location.label).toBe('sheet "Other", row 1');
  });

  it('reads times, true and false, gaps and formulas without a value', async () => {
    const data = await toFile((book) => {
      const sheet = book.addWorksheet('S');
      sheet.getCell('A1').value = 0.75;
      sheet.getCell('A1').numFmt = 'hh:mm';
      sheet.getCell('C1').value = true;
      sheet.getCell('D1').value = 0.5;
      sheet.getCell('D1').numFmt = '0.0 "days"';
      sheet.getCell('E1').value = { formula: 'A1+1' } as ExcelJS.CellFormulaValue;
    });
    const file = await app.addUpload('times.xlsx', data);
    expect(await app.readAll(file.id)).toBe('| 18:00:00 |  | TRUE | 0.5 |\n|---|---|---|---|\n');
    expect(file.warnings[0]).toMatch(/^1 formula/);
  });

  it('finds the header below a title, also with an empty first cell', async () => {
    const data = await toFile((book) => {
      book.addWorksheet('A').addRows([['Sales'], [], [null, 'Total'], ['a|b', 5], [null, 6]]);
      book.addWorksheet('B').addRows([['one'], ['two']]);
    });
    const file = await app.addUpload('titles.xlsx', data);
    expect(await app.readAll(file.id)).toBe(
      'Sales\n|  | Total |\n|---|---|\n| a\\|b | 5 |\n|  | 6 |\none\ntwo\n',
    );
  });

  it('is quick when a sheet is nearly empty but very large', async () => {
    const data = await toFile((book) => {
      const sheet = book.addWorksheet('S');
      sheet.getCell('A1').value = 'first';
      sheet.getCell('XFD1048576').value = 'last';
    });
    const start = performance.now();
    const file = await app.addUpload('sparse.xlsx', data);
    expect(performance.now() - start).toBeLessThan(5000);
    const text = await app.readAll(file.id);
    expect(text).toBe('first\nlast\n');
  });
});

describe('PowerPoint', () => {
  it('uses the order shown in PowerPoint and includes tables and notes', async () => {
    const deck = new Presentation();
    const first = deck.addSlide();
    first.addText('מפת דרכים 2026', { x: 1, y: 1 });
    first.addNotes('לא לשכוח להזכיר את התקציב');
    const second = deck.addSlide();
    second.addText('Pricing', { x: 1, y: 1 });
    second.addTable(
      [
        [{ text: 'Plan' }, { text: 'Price' }],
        [{ text: 'Basic' }, { text: '₪99' }],
      ],
      { x: 1, y: 2 },
    );
    deck.addSlide().addText('Questions', { x: 1, y: 1 });
    const parts = unzipSync(new Uint8Array((await deck.write({ outputType: 'nodebuffer' })) as Buffer));

    // Move the last slide to the front, as PowerPoint does: only the list changes, not the file names.
    const xml = strFromU8(parts['ppt/presentation.xml']!);
    const [, before, list, after] = /^([\s\S]*<p:sldIdLst>)([\s\S]*?)(<\/p:sldIdLst>[\s\S]*)$/.exec(xml)!;
    const ids = list!.match(/<p:sldId [^>]*>/g)!;
    parts['ppt/presentation.xml'] = strToU8(before! + ids[2] + ids[0] + ids[1] + after);

    const file = await app.addUpload('deck.pptx', zipSync(parts));
    expect(file).toMatchObject({ status: 'ready', type: 'pptx' });
    expect(await app.readAll(file.id)).toBe(
      'Questions\n\nמפת דרכים 2026\n\nSpeaker notes:\nלא לשכוח להזכיר את התקציב\n\nPricing\n|  |  |\n|---|---|\n| Plan | Price |\n| Basic | ₪99 |\n\n\n',
    );
    expect((await search('התקציב', file.id))[0]!.location).toEqual({
      kind: 'slide',
      label: 'slide 2',
      slide: 2,
    });
    expect((await search('Basic', file.id))[0]!.location.label).toBe('slide 3');

    // A header that PowerPoint marks, and columns from right to left.
    const slides = Object.keys(parts).filter((name) => name.startsWith('ppt/slides/slide'));
    for (const name of slides) {
      const slide = strFromU8(parts[name]!).replace(/<a:tblPr[^>]*>/, (tag) =>
        tag.replace('<a:tblPr', '<a:tblPr firstRow="1" rtl="1"'),
      );
      parts[name] = strToU8(slide);
    }
    const marked = await app.addUpload('marked.pptx', zipSync(parts));
    expect(await app.readAll(marked.id)).toContain('Pricing\n| Plan | Price |\n|---|---|\n| Basic | ₪99 |\n');
  });
});

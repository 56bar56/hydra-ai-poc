import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as docx from 'docx';
import pptxgenModule from 'pptxgenjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractFile } from '../src/library/extract/index.ts';
import type { FileType, Location } from '../src/library/types.ts';
import { tempFolder } from './helpers/app.ts';
import { makePdf } from './helpers/pdf.ts';

// The types of this package describe its CommonJS build.
const Presentation = pptxgenModule as unknown as typeof pptxgenModule.default;

let folder: Awaited<ReturnType<typeof tempFolder>>;
beforeAll(async () => {
  folder = await tempFolder();
});
afterAll(() => folder.remove());

let files = 0;
async function warningsOf(type: FileType, data: Uint8Array) {
  const path = join(folder.path, `${files++}.${type}`);
  await writeFile(path, data);
  return (await extractFile(path, type, new AbortController().signal)).warnings;
}
const unread = (count: number, ...locations: Partial<Location>[]) => [
  expect.objectContaining({
    code: 'UNREAD_PICTURES',
    count,
    locations: locations.map((item) => expect.objectContaining(item)),
  }),
];

describe('PDF', () => {
  /** A striped picture. Pictures with another number of pixels are other pictures. */
  const picture = (x: number, y: number, width: number, height: number, pixels = 64) =>
    `q ${width} 0 0 ${height} ${x} ${y} cm BI /W ${pixels} /H ${pixels} /BPC 1 /CS /G /F /AHx ID ${'0f'.repeat(Math.ceil(pixels / 8) * pixels)}> EI Q `;
  const text = (words: string, y = 700) => `BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET `;
  const read = (...pages: string[]) => warningsOf('pdf', makePdf(pages.map((draw) => ({ draw }))));

  it('names the pages with a picture that was not read', async () => {
    const chart = picture(100, 100, 400, 300);
    const warnings = await read(
      text('Only text'),
      text('A chart') + chart + picture(100, 450, 300, 200, 72),
      text('More') + picture(80, 90, 400, 300, 80),
    );
    expect(warnings).toEqual(unread(3, { kind: 'page', page: 2 }, { kind: 'page', page: 3 }));
    expect(warnings[0]!.message).toBe(
      '3 picture(s) were not read, so what is in them cannot be found: page 2, page 3',
    );
  });

  it.each([
    ['a logo or a portrait', text('Letter') + picture(450, 700, 100, 80)],
    ['a line or a gradient', text('Title') + picture(0, 300, 612, 200, 8)],
    ['a picture outside the page', text('Page') + picture(700, 100, 400, 400)],
    [
      'a background or a scan with its text',
      picture(0, 0, 612, 792) + text('The text that belongs to this whole page'),
    ],
    [
      'a scan with hidden text',
      picture(0, 0, 612, 792) + `3 Tr ${text('The text that belongs to this whole page')}`,
    ],
  ])('does not warn about %s', async (_, page) => {
    expect(await read(page)).toEqual([]);
  });

  it('does not warn about a picture that is on several pages', async () => {
    const same = picture(100, 100, 400, 300);
    expect(await read(text('One') + same, text('Two') + same)).toEqual([]);
  });

  it('warns once about a page without text, and not about a blank page', async () => {
    const warnings = await read(text('Start'), picture(50, 50, 500, 600), '');
    expect(warnings).toEqual([
      expect.objectContaining({ code: 'NO_TEXT', count: 1, locations: [{ kind: 'page', page: 2 }] }),
    ]);
  });
});

// A real picture of one pixel. Its size in the document is what counts.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** Other bytes at the end make another file, and readers ignore them. */
const png = (id: number) => Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.from([id])]);

describe('PowerPoint', () => {
  const slides = async (build: (deck: InstanceType<typeof Presentation>) => void) => {
    const deck = new Presentation(); // 10 by 5.625 inches
    build(deck);
    return warningsOf('pptx', new Uint8Array((await deck.write({ outputType: 'nodebuffer' })) as Buffer));
  };
  const image = (id: number, x: number, y: number, w: number, h: number) => ({
    data: `image/png;base64,${png(id).toString('base64')}`,
    x,
    y,
    w,
    h,
  });

  it('names the slides with a picture that was not read', async () => {
    const warnings = await slides((deck) => {
      deck.addSlide().addText('Welcome', { x: 1, y: 1 });
      const slide = deck.addSlide();
      slide.addText('Results', { x: 1, y: 0.3, w: 3, h: 0.5 });
      slide.addImage(image(1, 1, 1, 6, 4));
      slide.addImage(image(2, 9, 0, 0.6, 0.6)); // a logo
    });
    expect(warnings).toEqual(unread(1, { kind: 'slide', slide: 2 }));
  });

  it('does not warn about a background, or a picture on several slides', async () => {
    const warnings = await slides((deck) => {
      const first = deck.addSlide();
      first.addImage(image(1, 0, 0, 10, 5.625));
      first.addText('The text that belongs to this whole slide', { x: 2, y: 2, w: 6, h: 1 });
      for (const title of ['Two', 'Three']) {
        const slide = deck.addSlide();
        slide.addText(title, { x: 1, y: 0.2, w: 2, h: 0.4 });
        slide.addImage(image(3, 1, 1, 6, 4));
      }
    });
    expect(warnings).toEqual([]);
  });
});

describe('Word', () => {
  const { Document, HeadingLevel, ImageRun, Packer, Paragraph } = docx;
  const heading = (text: string) => new Paragraph({ text, heading: HeadingLevel.HEADING_1 });
  const image = (id: number, width: number, height: number, behindDocument = false) =>
    new Paragraph({
      children: [
        new ImageRun({
          type: 'png',
          data: png(id),
          transformation: { width, height },
          ...(behindDocument && {
            floating: { behindDocument, horizontalPosition: { offset: 0 }, verticalPosition: { offset: 0 } },
          }),
        }),
      ],
    });
  const read = async (...children: docx.Paragraph[]) =>
    warningsOf('docx', await Packer.toBuffer(new Document({ sections: [{ children }] })));

  it('names the headings with a picture that was not read', async () => {
    const warnings = await read(
      heading('מבוא'),
      new Paragraph('טקסט'),
      image(1, 40, 40),
      heading('תוצאות'),
      image(2, 500, 300),
      image(3, 500, 300),
    );
    expect(warnings).toEqual(unread(2, { kind: 'section', headings: ['תוצאות'] }));
    expect(warnings[0]!.message).toMatch(/found: תוצאות$/);
  });

  it('gives only the number when there are no headings', async () => {
    const warnings = await read(new Paragraph('Text'), image(1, 500, 300));
    expect(warnings).toEqual(unread(1, { kind: 'section', headings: [] }));
    expect(warnings[0]!.message).toMatch(/found$/);
  });

  it('does not warn about a watermark, or a picture that is used twice', async () => {
    expect(await read(new Paragraph('Text'), image(1, 500, 600, true))).toEqual([]);
    expect(
      await read(new Paragraph('Text'), image(2, 500, 300), new Paragraph('More'), image(2, 500, 300)),
    ).toEqual([]);
  });
});

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as docx from 'docx';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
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

  it('warns about a page whose picture cannot be drawn', async () => {
    expect(await read(text('Start'), 'q 500 0 0 600 50 50 cm /I Do Q')).toEqual([
      expect.objectContaining({ code: 'NO_TEXT', locations: [{ kind: 'page', page: 2 }] }),
    ]);
  });

  it('still reads a document with a page that cannot be drawn', async () => {
    const pdf = makePdf([{ draw: text('Start') }, { draw: '1 1 5 5 re f' }]).toString('latin1');
    const at = pdf.lastIndexOf('[0 0 612 792]');
    const odd = `${pdf.slice(0, at)}[0 0 99999 1]${pdf.slice(at + 13)}`;
    expect(await warningsOf('pdf', Buffer.from(odd, 'latin1'))).toEqual([
      expect.objectContaining({ code: 'NO_TEXT' }),
    ]);
  });

  it('measures only the part of a cropped picture that can be seen', async () => {
    const crop = (width: number) => `q 100 100 ${width} 300 re W n ${picture(0, 0, 612, 792)}Q `;
    expect(await read(text('Icon') + crop(60))).toEqual([]);
    expect(await read(text('Chart') + crop(400))).toEqual(unread(1, { kind: 'page', page: 1 }));
  });

  it('does not take two pictures without compression for the same one', async () => {
    const raw = (letter: string) =>
      `q 400 0 0 300 100 100 cm BI /W 64 /H 64 /BPC 8 /CS /G ID ${letter.repeat(64 * 64)} EI Q `;
    expect(await read(text('One') + raw('a'), text('Two') + raw('b'))).toEqual(
      unread(2, { kind: 'page', page: 1 }, { kind: 'page', page: 2 }),
    );
    expect(await read(text('One') + raw('a'), text('Two') + raw('a'))).toEqual([]);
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
  /** `withoutSizes` leaves the size of the pictures to the layout, as PowerPoint does. */
  const slides = async (build: (deck: InstanceType<typeof Presentation>) => void, withoutSizes = false) => {
    const deck = new Presentation(); // 10 by 5.625 inches
    build(deck);
    const parts = unzipSync(new Uint8Array((await deck.write({ outputType: 'nodebuffer' })) as Buffer));
    if (withoutSizes) {
      const xml = strFromU8(parts['ppt/slides/slide1.xml']!);
      const changed = xml.replace(/<p:pic>[\s\S]*?<\/p:pic>/g, (picture) =>
        picture.replace(/<a:xfrm[\s\S]*?<\/a:xfrm>/, ''),
      );
      expect(changed).not.toBe(xml);
      parts['ppt/slides/slide1.xml'] = strToU8(changed);
    }
    return warningsOf('pptx', zipSync(parts));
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

  it('finds the size of a picture in its layout, and leaves out what is beside the slide', async () => {
    const make = (w: number, h: number) =>
      slides((deck) => {
        deck.defineSlideMaster({
          title: 'WITH_PICTURE',
          objects: [
            { placeholder: { options: { name: 'picture', type: 'pic', x: 1, y: 1, w, h }, text: '' } },
          ],
        });
        const slide = deck.addSlide({ masterName: 'WITH_PICTURE' });
        slide.addText('Results', { x: 1, y: 0.2, w: 3, h: 0.5 });
        slide.addImage({ ...image(1, 0, 0, 1, 1), placeholder: 'picture' });
      }, true);
    expect(await make(6, 4)).toEqual(unread(1, { kind: 'slide', slide: 1 }));
    expect(await make(1, 1)).toEqual([]);
    expect(
      await slides((deck) => {
        const slide = deck.addSlide();
        slide.addText('Results', { x: 1, y: 0.2, w: 3, h: 0.5 });
        slide.addImage(image(2, 20, 0, 6, 4));
      }),
    ).toEqual([]);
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

  it('finds pictures in the form of old versions of Word', async () => {
    const parts = unzipSync(
      await Packer.toBuffer(
        new Document({ sections: [{ children: [new Paragraph('Text'), image(1, 40, 40)] }] }),
      ),
    );
    const xml = strFromU8(parts['word/document.xml']!);
    const relation = /r:embed="([^"]+)"/.exec(xml)![1]!;
    const old = (tag: string, size: string) => {
      const shape = `<w:${tag}><v:shape xmlns:v="urn:schemas-microsoft-com:vml" style="${size}"><v:imagedata r:id="${relation}"/></v:shape></w:${tag}>`;
      const changed = xml.replace(/<w:drawing>[\s\S]*<\/w:drawing>/, shape);
      return warningsOf('docx', zipSync({ ...parts, 'word/document.xml': strToU8(changed) }));
    };
    expect(await old('pict', 'width:400pt;height:300pt')).toEqual(unread(1, { kind: 'section' }));
    expect(await old('object', 'width:6in; height:10cm')).toEqual(unread(1, { kind: 'section' }));
    expect(await old('object', 'width:40pt;height:20pt')).toEqual([]);
  });

  it('does not warn about a watermark, or a picture that is used twice', async () => {
    expect(await read(new Paragraph('Text'), image(1, 500, 600, true))).toEqual([]);
    expect(await read(new Paragraph('Text'), image(2, 500, 300), image(2, 500, 300))).toEqual([]);
  });
});

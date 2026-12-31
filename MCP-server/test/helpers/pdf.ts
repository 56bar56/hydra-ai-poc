import { deflateSync } from 'node:zlib';
import sharp from 'sharp';

/**
 * Builds a small PDF with one line of English text per page. An empty string makes a page without text.
 * A page can also be given as PDF drawing commands. Its font is F1. In F2, "~" is the accent U+0301.
 * The picture I is a damaged JPEG of 900 by 1200 pixels.
 */
export function makePdf(pages: (string | { draw: string })[], options: { password?: boolean } = {}): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const accents = 4 + pages.length * 2;
  for (const [i, text] of pages.entries()) {
    const content =
      typeof text !== 'string' ? text.draw : text === '' ? '' : `BT /F1 12 Tf 72 700 Td (${text}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R /F2 ${accents} 0 R >> /XObject << /I ${accents + 2} 0 R >> >> >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  }
  const map = '1 begincodespacerange <00> <ff> endcodespacerange 1 beginbfchar <7e> <0301> endbfchar';
  objects.push(
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode ${accents + 1} 0 R >>`,
    `<< /Length ${map.length} >>\nstream\n${map}\nendstream`,
    '<< /Type /XObject /Subtype /Image /Width 900 /Height 1200 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length 6 >>\nstream\nbroken\nendstream',
  );
  let encrypt = '';
  if (options.password) {
    const key = '41'.repeat(32); // fits no password
    objects.push(`<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <${key}> /U <${key}> >>`);
    encrypt = `/Encrypt ${objects.length} 0 R /ID [<${'42'.repeat(16)}> <${'42'.repeat(16)}>]`;
  }
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, '0');
  });
  const table = offsets.map((offset) => `${offset} 00000 n \n`).join('');
  const size = objects.length + 1;
  body += `xref\n0 ${size}\n0000000000 65535 f \n${table}trailer << /Size ${size} /Root 1 0 R ${encrypt} >>\nstartxref\n${body.length}\n%%EOF`;
  return Buffer.from(body, 'latin1');
}

/**
 * Builds a PDF whose pages are full-page images, or text when a page is a string.
 * A PNG buffer is decoded to raw RGB and stored as a Flate-compressed image XObject.
 */
export async function makeScannedPdf(pages: Buffer | string | Array<Buffer | string>): Promise<Buffer> {
  const entries = Array.isArray(pages) ? pages : [pages];
  const objects: Array<Buffer | string> = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const kids: number[] = [];

  for (const entry of entries) {
    if (typeof entry === 'string') {
      const content = entry === '' ? '' : `BT /F1 12 Tf 72 700 Td (${escapePdfText(entry)}) Tj ET`;
      const contentNumber = objects.length + 1;
      objects.push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
      const pageNumber = objects.length + 1;
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentNumber} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      );
      kids.push(pageNumber);
      continue;
    }

    const { data, info } = await sharp(entry)
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) throw new Error(`Expected a 3-channel image, got ${info.channels}`);
    const compressed = deflateSync(data);
    const imageNumber = objects.length + 1;
    objects.push(
      Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
          'latin1',
        ),
        compressed,
        Buffer.from('\nendstream', 'latin1'),
      ]),
    );
    const content = 'q\n612 0 0 792 0 0 cm\n/Im0 Do\nQ';
    const contentNumber = objects.length + 1;
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const pageNumber = objects.length + 1;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentNumber} 0 R /Resources << /XObject << /Im0 ${imageNumber} 0 R >> >> >>`,
    );
    kids.push(pageNumber);
  }

  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] >>`;
  return serializePdf(objects);
}

export interface TextAndImagePage {
  text?: string;
  image?: Buffer;
  /** Emits an image XObject that PDFium reports but cannot render. */
  brokenImage?: boolean;
}

/**
 * Builds a PDF with native text and an embedded image on the same page.
 * A PNG buffer is decoded to raw RGB and stored as a Flate-compressed image XObject.
 */
export async function makeTextAndImagePdf(pages: TextAndImagePage | TextAndImagePage[]): Promise<Buffer> {
  const entries = Array.isArray(pages) ? pages : [pages];
  const objects: Array<Buffer | string> = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const kids: number[] = [];

  for (const entry of entries) {
    const resources: string[] = [];
    let imageName: string | undefined;
    if (entry.brokenImage) {
      const imageNumber = objects.length + 1;
      objects.push(
        '<< /Type /XObject /Subtype /Image /Width 80 /Height 80 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length 0 >>\nstream\n\nendstream',
      );
      imageName = 'Im0';
      resources.push(`/XObject << /${imageName} ${imageNumber} 0 R >>`);
    } else if (entry.image) {
      const { data, info } = await sharp(entry.image)
        .flatten({ background: '#ffffff' })
        .toColourspace('srgb')
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (info.channels !== 3) throw new Error(`Expected a 3-channel image, got ${info.channels}`);
      const compressed = deflateSync(data);
      const imageNumber = objects.length + 1;
      objects.push(
        Buffer.concat([
          Buffer.from(
            `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
            'latin1',
          ),
          compressed,
          Buffer.from('\nendstream', 'latin1'),
        ]),
      );
      imageName = 'Im0';
      resources.push(`/XObject << /${imageName} ${imageNumber} 0 R >>`);
    }
    let content = '';
    if (entry.text) {
      content += `BT /F1 12 Tf 72 700 Td (${escapePdfText(entry.text)}) Tj ET\n`;
      resources.unshift('/Font << /F1 3 0 R >>');
    }
    if (imageName) content += `q\n120 0 0 120 72 520 cm\n/${imageName} Do\nQ\n`;
    const contentNumber = objects.length + 1;
    objects.push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream`);
    const pageNumber = objects.length + 1;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentNumber} 0 R /Resources << ${resources.join(' ')} >> >>`,
    );
    kids.push(pageNumber);
  }

  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] >>`;
  return serializePdf(objects);
}

function serializePdf(objects: Array<Buffer | string>): Buffer {
  let body = Buffer.from('%PDF-1.4\n', 'latin1');
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(body.length);
    body = Buffer.concat([
      body,
      Buffer.from(`${index + 1} 0 obj\n`, 'latin1'),
      typeof object === 'string' ? Buffer.from(object, 'latin1') : object,
      Buffer.from('\nendobj\n', 'latin1'),
    ]);
  }
  const startxref = body.length;
  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  const size = objects.length + 1;
  const xref = `xref\n0 ${size}\n0000000000 65535 f \n${table}trailer << /Size ${size} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF`;
  return Buffer.concat([body, Buffer.from(xref, 'latin1')]);
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

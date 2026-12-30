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

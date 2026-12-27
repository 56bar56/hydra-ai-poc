import type { ExtractedSection } from '../chunker.ts';
import type { Extraction } from './index.ts';
import { OfficePackage } from './office.ts';

export async function extractPptx(path: string): Promise<Extraction> {
  const office = await OfficePackage.open(path);
  try {
    const main = await office.mainPart('ppt/presentation.xml');
    const relations = await office.relations(main);
    // This list has the order shown in PowerPoint. The file names do not.
    const slides: string[] = [];
    await office.read(main, {
      open(name, attributes) {
        const target = name === 'sldId' && relations.get(attributes.relation ?? '')?.target;
        if (target) slides.push(target);
      },
    });

    const sections: ExtractedSection[] = [];
    for (const [index, slide] of slides.entries()) {
      const lines = await readLines(office, slide);
      const notes = [...(await office.relations(slide)).values()].find((part) => part.type === 'notesSlide');
      const noteLines = notes && office.has(notes.target) ? await readLines(office, notes.target) : [];
      if (noteLines.length > 0) lines.push('', 'Speaker notes:', ...noteLines);
      if (lines.length === 0) continue;
      sections.push({ text: `${lines.join('\n')}\n\n`, location: { kind: 'slide', slide: index + 1 } });
    }
    return { sections, warnings: [] };
  } finally {
    office.close();
  }
}

async function readLines(office: OfficePackage, part: string): Promise<string[]> {
  const lines: string[] = [];
  let row: string[] | undefined;
  let cell: string[] | undefined;
  let paragraph = '';
  let inText = false;
  let inSlideNumber = false;
  let shapeIsDecoration = false;
  await office.read(part, {
    open(name, attributes) {
      if (name === 'sp') shapeIsDecoration = false;
      // Slide numbers, dates and footers repeat on every slide.
      else if (name === 'ph') shapeIsDecoration = /^(sldNum|dt|ftr|hdr)$/.test(attributes.type ?? '');
      else if (name === 'tr') row = [];
      else if (name === 'tc') cell = [];
      else if (name === 'p') paragraph = '';
      else if (name === 'fld') inSlideNumber = attributes.type === 'slidenum';
      else if (name === 't') inText = true;
      else if (name === 'br') paragraph += '\n';
    },
    text(text) {
      if (inText && !inSlideNumber && !shapeIsDecoration) paragraph += text;
    },
    close(name) {
      if (name === 't') inText = false;
      else if (name === 'fld') inSlideNumber = false;
      else if (name === 'sp') shapeIsDecoration = false;
      else if (name === 'p' && paragraph.trim() !== '') {
        (cell ?? lines).push(paragraph.trim());
        paragraph = '';
      } else if (name === 'tc') {
        row?.push((cell ?? []).join(' '));
        cell = undefined;
      } else if (name === 'tr') {
        if (row?.some((text) => text !== '')) lines.push(row.join(' | '));
        row = undefined;
      }
    },
  });
  return lines;
}

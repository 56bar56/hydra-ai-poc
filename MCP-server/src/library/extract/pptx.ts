import type { Location } from '../types.ts';
import type { ExtractTools, PendingBlock } from './context.ts';
import type { Extraction } from './index.ts';
import { OfficePackage, type Relation } from './office.ts';

interface SlideContent {
  lines: string[];
  images: string[];
}

export async function extractPptx(path: string, tools: ExtractTools): Promise<Extraction> {
  const office = await OfficePackage.open(path);
  try {
    const context = tools.context;
    const main = await office.mainPart('ppt/presentation.xml');
    const presentationRelations = await office.relations(main);
    // This list has the order shown in PowerPoint. The file names do not.
    const slides: string[] = [];
    await office.read(main, {
      open(name, attributes) {
        const target = name === 'sldId' && presentationRelations.get(attributes.relation ?? '')?.target;
        if (target) slides.push(target);
      },
    });

    const pending: PendingBlock[] = [];
    for (const [index, slide] of slides.entries()) {
      const relations = await office.relations(slide);
      const content = await readLines(office, slide, relations, true);
      const lines = content.lines;
      const notes = [...relations.values()].find((part) => part.type === 'notesSlide');
      const noteLines =
        notes && office.has(notes.target)
          ? (await readLines(office, notes.target, await office.relations(notes.target), false)).lines
          : [];
      if (noteLines.length > 0) lines.push('', 'Speaker notes:', ...noteLines);

      const location: Location = { kind: 'slide', slide: index + 1 };
      if (lines.length > 0) {
        pending.push({
          kind: 'section',
          section: { text: `${lines.join('\n')}\n\n`, location },
        });
      }
      for (const relationId of content.images) {
        const target = relations.get(relationId)?.target;
        if (!target) continue;
        pending.push({
          kind: 'image',
          pending: {
            location,
            load: async () => {
              const size = office.entrySize(target);
              if (size === undefined) return null;
              if (size > context.maxImageBytes) {
                tools.noteTooLarge();
                return null;
              }
              return { data: await office.readBytes(target) };
            },
          },
        });
      }
    }
    return await tools.materialize(pending);
  } finally {
    office.close();
  }
}

async function readLines(
  office: OfficePackage,
  part: string,
  relations: Map<string, Relation>,
  collectImages: boolean,
): Promise<SlideContent> {
  const lines: string[] = [];
  const images: string[] = [];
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
      else if (name === 'blip' && attributes.embed && relations.has(attributes.embed)) {
        if (collectImages) images.push(attributes.embed);
      } else if (name === 'imagedata' && attributes.relation && relations.has(attributes.relation)) {
        if (collectImages) images.push(attributes.relation);
      }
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
  return { lines, images };
}

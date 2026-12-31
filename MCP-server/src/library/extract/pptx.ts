import { writeTable, type Table, type TableLine } from '../tables.ts';
import type { Location } from '../types.ts';
import type { ExtractTools, PendingBlock } from './context.ts';
import type { Extraction } from './index.ts';
import { OfficePackage } from './office.ts';
import { warnAboutPictures, type Picture } from './pictures.ts';

export async function extractPptx(path: string, tools: ExtractTools): Promise<Extraction> {
  const office = await OfficePackage.open(path);
  try {
    const main = await office.mainPart('ppt/presentation.xml');
    const relations = await office.relations(main);
    // This list has the order shown in PowerPoint. The file names do not.
    const slides: string[] = [];
    let size: Box = { x: 0, y: 0, width: 0, height: 0 };
    await office.read(main, {
      open(name, attributes) {
        const target = name === 'sldId' && relations.get(attributes.relation ?? '')?.target;
        if (target) slides.push(target);
        if (name === 'sldSz') size = { ...size, width: Number(attributes.cx), height: Number(attributes.cy) };
      },
    });

    const pending: PendingBlock[] = [];
    const pictures: Picture[] = [];
    const layouts = new Map<string, Shape[]>();
    for (const [index, slide] of slides.entries()) {
      const lines = await readLines(office, slide);
      const parts = await office.relations(slide);
      const slidePictures = await readPictures(office, slide, size, layouts);
      const notes = [...parts.values()].find((part) => part.type === 'notesSlide');
      const noteLines = notes && office.has(notes.target) ? await readLines(office, notes.target) : [];
      if (noteLines.length > 0) lines.push({ text: '\nSpeaker notes:\n' }, ...noteLines);
      if (lines.length > 0) {
        lines.push({ text: '\n' });
        for (const line of joinText(lines)) {
          pending.push({
            kind: 'section',
            section: { ...line, location: { kind: 'slide', slide: index + 1 } },
          });
        }
      }
      for (const picture of slidePictures) {
        const part = parts.get(picture.relation)?.target;
        if (!part) continue; // a link to a picture outside the file
        const key = office.contentKey(part);
        const location: Location = { kind: 'slide', slide: index + 1 };
        pictures.push({ ...picture, key, place: index, location });
        pending.push({
          kind: 'image',
          pending: {
            location,
            load: async () => {
              const imageSize = office.entrySize(part);
              if (imageSize === undefined) return null;
              if (imageSize > tools.context.maxImageBytes) {
                tools.noteTooLarge();
                return null;
              }
              return { data: await office.readBytes(part) };
            },
          },
        });
      }
    }
    const extraction = await tools.materialize(pending);
    extraction.warnings.unshift(...warnAboutPictures(pictures));
    return extraction;
  } finally {
    office.close();
  }
}

/** A slide is one section, except for the rows of its tables. */
function joinText(lines: TableLine[]): TableLine[] {
  const joined: TableLine[] = [];
  for (const line of lines) {
    const last = joined.at(-1);
    if (last && !last.row && !line.row) last.text += line.text;
    else joined.push({ ...line });
  }
  return joined;
}

async function readLines(office: OfficePackage, part: string): Promise<TableLine[]> {
  const lines: TableLine[] = [];
  let table: Table | undefined;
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
      else if (name === 'tbl') table = { rows: [], headerRows: 0, isRightToLeft: false };
      else if (name === 'tblPr' && table) {
        table.headerRows = isOn(attributes.firstRow) ? 1 : 0;
        table.isRightToLeft = isOn(attributes.rtl);
      } else if (name === 'tr') row = [];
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
        if (cell) cell.push(paragraph.trim());
        else lines.push({ text: `${paragraph.trim()}\n` });
        paragraph = '';
      } else if (name === 'tc') {
        row?.push((cell ?? []).join(' '));
        cell = undefined;
      } else if (name === 'tr') {
        if (row) table?.rows.push(row);
        row = undefined;
      } else if (name === 'tbl' && table) {
        for (const line of writeTable(table)) lines.push(line);
        table = undefined;
      }
    },
  });
  return lines;
}

const isOn = (value: string | undefined) => value === '1' || value === 'true';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A shape, a picture, or a group of them. */
interface Shape {
  kind: string;
  /** Its place. Missing when the slide's layout decides it. */
  box?: Box;
  /** Only for a group: the units that its shapes use. */
  inner?: Box;
  letters: number;
  relation: string;
  isDecoration: boolean;
  /** The part of the layout that it fills. */
  placeholder?: { index: string; type: string };
}

const SHAPES = new Set(['sp', 'pic', 'graphicFrame', 'grpSp']);

/** The shapes of a slide, a layout or a master. */
async function readShapes(office: OfficePackage, part: string): Promise<Shape[]> {
  const shapes: Shape[] = [];
  const open: Shape[] = [];
  let inText = false;
  let transform: { box: Box; inner: Box } | undefined;
  await office.read(part, {
    open(name, attributes) {
      const shape = open.at(-1);
      const x = Number(attributes.x ?? attributes.cx);
      const y = Number(attributes.y ?? attributes.cy);
      if (SHAPES.has(name)) open.push({ kind: name, letters: 0, relation: '', isDecoration: false });
      else if (name === 'xfrm') transform = { box: { ...NO_BOX }, inner: { ...NO_BOX } };
      else if (transform && name === 'off') transform.box = { ...transform.box, x, y };
      else if (transform && name === 'ext') transform.box = { ...transform.box, width: x, height: y };
      else if (transform && name === 'chOff') transform.inner = { ...transform.inner, x, y };
      else if (transform && name === 'chExt') transform.inner = { ...transform.inner, width: x, height: y };
      else if (name === 't') inText = true;
      else if (!shape) return;
      else if (name === 'ph')
        shape.placeholder = { index: attributes.idx ?? '', type: attributes.type ?? '' };
      else if (name === 'blip') shape.relation = attributes.embed ?? '';
      // Marked in PowerPoint as decoration, for people who use a screen reader.
      else if (name === 'decorative') shape.isDecoration = attributes.val === '1';
    },
    text(text) {
      const shape = open.at(-1);
      if (inText && shape) shape.letters += text.replace(/\s/g, '').length;
    },
    close(name) {
      const shape = open.at(-1);
      if (name === 't') inText = false;
      else if (name === 'xfrm') {
        if (transform && shape) Object.assign(shape, transform);
        transform = undefined;
      } else if (SHAPES.has(name) && shape) {
        open.pop();
        if (name === 'grpSp') return;
        shape.box &&= open.reduceRight(intoGroup, shape.box);
        shapes.push(shape);
      }
    },
  });
  return shapes;
}

/** The pictures of one slide. Those of its layout are not in it, and they are only decoration. */
async function readPictures(office: OfficePackage, slide: string, size: Box, layouts: Map<string, Shape[]>) {
  const shapes = await readShapes(office, slide);
  const layout = await readLayouts(office, slide, layouts);
  for (const shape of shapes) shape.box ??= findPlaceholder(shape, layout)?.box;

  return shapes
    .filter(({ kind, relation, isDecoration }) => kind === 'pic' && relation !== '' && !isDecoration)
    .map(({ relation, box }) => {
      // Without a size it is probably large, because someone chose a layout for it.
      const seen = box ? onSlide(box, size) : size;
      const share = (seen.width * seen.height) / (size.width * size.height) || 0;
      const letters = shapes
        // Text without a known place is probably on a picture that fills the slide.
        .filter(
          (shape) => shape.kind !== 'pic' && (shape.box ? box && isInside(shape.box, box) : share > 0.8),
        )
        .reduce((sum, shape) => sum + shape.letters, 0);
      return { relation, share, letters };
    });
}

/** The shapes that decide where the empty places of a slide are: first its layout, then the master. */
async function readLayouts(
  office: OfficePackage,
  slide: string,
  known: Map<string, Shape[]>,
): Promise<Shape[]> {
  const target = async (part: string, type: string) =>
    [...(await office.relations(part)).values()].find((relation) => relation.type === type)?.target;
  const layout = await target(slide, 'slideLayout');
  if (!layout || !office.has(layout)) return [];
  let shapes = known.get(layout);
  if (!shapes) {
    const master = await target(layout, 'slideMaster');
    shapes = await readShapes(office, layout);
    if (master && office.has(master)) shapes = [...shapes, ...(await readShapes(office, master))];
    known.set(layout, shapes);
  }
  return shapes;
}

function findPlaceholder({ placeholder }: Shape, layout: Shape[]): Shape | undefined {
  if (!placeholder) return undefined;
  const { index, type } = placeholder;
  const withBox = layout.filter((shape) => shape.box && shape.placeholder);
  return (
    withBox.find((shape) => index !== '' && shape.placeholder!.index === index) ??
    withBox.find((shape) => shape.placeholder!.type === type)
  );
}

/** The part of a picture that is on the slide. */
function onSlide(box: Box, size: Box): Box {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(size.width, box.x + box.width) - x),
    height: Math.max(0, Math.min(size.height, box.y + box.height) - y),
  };
}

const NO_BOX: Box = { x: 0, y: 0, width: 0, height: 0 };

/** Turns the place of a shape in a group into a place on the slide. */
function intoGroup(shape: Box, { box, inner }: Shape): Box {
  if (!box || !inner || !(inner.width > 0) || !(inner.height > 0)) return shape;
  const [scaleX, scaleY] = [box.width / inner.width, box.height / inner.height];
  return {
    x: box.x + (shape.x - inner.x) * scaleX,
    y: box.y + (shape.y - inner.y) * scaleY,
    width: shape.width * scaleX,
    height: shape.height * scaleY,
  };
}

/** Whether the middle of a shape is on a picture. */
function isInside(shape: Box, picture: Box): boolean {
  const [x, y] = [shape.x + shape.width / 2, shape.y + shape.height / 2];
  return x > picture.x && x < picture.x + picture.width && y > picture.y && y < picture.y + picture.height;
}

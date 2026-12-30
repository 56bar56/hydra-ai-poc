import type { Location } from '../types.ts';
import type { ExtractContext, ExtractTools, PendingBlock } from './context.ts';
import type { Extraction } from './index.ts';
import { OfficePackage, type Relation } from './office.ts';

export async function extractDocx(path: string, tools: ExtractTools): Promise<Extraction> {
  const office = await OfficePackage.open(path);
  try {
    const main = await office.mainPart('word/document.xml');
    const mainRelations = await office.relations(main);
    const parts = [...mainRelations.values()];
    const styles = parts.find((part) => part.type === 'styles')?.target;
    const levels = styles && office.has(styles) ? await readHeadingLevels(office, styles) : new Map();

    const reader = new BodyReader(levels, office, tools, tools.context);
    await reader.read(main, mainRelations);
    for (const [type, title] of [
      ['footnotes', 'Footnotes'],
      ['endnotes', 'Endnotes'],
    ]) {
      const notes = parts.find((part) => part.type === type)?.target;
      if (!notes || !office.has(notes)) continue;
      reader.headings = [title!];
      await reader.read(notes, await office.relations(notes));
    }
    return await tools.materialize(reader.blocks);
  } finally {
    office.close();
  }
}

/** Heading level (0 is the highest) of each paragraph style, including inherited ones. */
async function readHeadingLevels(office: OfficePackage, part: string): Promise<Map<string, number>> {
  const levels = new Map<string, number>();
  const parents = new Map<string, string>();
  let style = '';
  await office.read(part, {
    open(name, attributes) {
      if (name === 'style') style = attributes.styleId ?? '';
      else if (name === 'basedOn') parents.set(style, attributes.val ?? '');
      else if (name === 'outlineLvl') levels.set(style, Number(attributes.val));
      else if (name === 'name') {
        const heading = /^heading (\d)$/i.exec(attributes.val ?? '');
        if (heading && !levels.has(style)) levels.set(style, Number(heading[1]) - 1);
      }
    },
  });
  for (const id of parents.keys()) {
    const seen = new Set<string>();
    let current: string | undefined = id;
    while (current && !levels.has(current) && !seen.has(current)) {
      seen.add(current);
      current = parents.get(current);
    }
    if (current && levels.has(current)) levels.set(id, levels.get(current)!);
  }
  return levels;
}

interface ParagraphDraft {
  text: string;
  level: number | undefined;
  images: string[];
}

class BodyReader {
  readonly #blocks: PendingBlock[] = [];
  headings: string[] = [];
  readonly #levels: Map<string, number>;
  readonly #office: OfficePackage;
  readonly #tools: ExtractTools;
  readonly #context: ExtractContext;
  #relations: Map<string, Relation> = new Map();
  #count = 0;
  #paragraphs: ParagraphDraft[] = [];
  #rows: string[][] = [];
  #rowImages: string[][] = [];
  #cells: string[][] = [];
  #cellImages: string[][] = [];
  #runDepth = 0;
  #inText = false;
  #moved = 0;

  constructor(
    levels: Map<string, number>,
    office: OfficePackage,
    tools: ExtractTools,
    context: ExtractContext,
  ) {
    this.#levels = levels;
    this.#office = office;
    this.#tools = tools;
    this.#context = context;
  }

  get blocks(): PendingBlock[] {
    return this.#blocks;
  }

  async read(part: string, relations: Map<string, Relation>): Promise<void> {
    this.#relations = relations;
    await this.#office.read(part, this);
  }

  open(name: string, attributes: Record<string, string>): void {
    const paragraph = this.#paragraphs.at(-1);
    if (name === 'moveFrom') this.#moved++;
    else if (name === 'p') this.#paragraphs.push({ text: '', level: undefined, images: [] });
    else if (name === 'tr') {
      this.#rows.push([]);
      this.#rowImages.push([]);
    } else if (name === 'tc') {
      this.#cells.push([]);
      this.#cellImages.push([]);
    } else if (name === 'r') this.#runDepth++;
    else if (name === 't') this.#inText = true;
    else if (!paragraph) return;
    else if (name === 'pStyle') paragraph.level ??= this.#levels.get(attributes.val ?? '');
    else if (name === 'outlineLvl') paragraph.level = Number(attributes.val);
    else if (name === 'blip' && attributes.embed) paragraph.images.push(attributes.embed);
    else if (name === 'imagedata' && attributes.relation) paragraph.images.push(attributes.relation);
    // "tab" also appears in paragraph settings, where it is not text.
    else if (this.#runDepth === 0) return;
    else if (name === 'tab') paragraph.text += '\t';
    else if (name === 'br' || name === 'cr') paragraph.text += '\n';
    else if (name === 'noBreakHyphen') paragraph.text += '-';
  }

  text(text: string): void {
    const paragraph = this.#paragraphs.at(-1);
    if (this.#inText && this.#moved === 0 && paragraph) paragraph.text += text;
  }

  close(name: string): void {
    if (name === 'moveFrom') this.#moved--;
    else if (name === 't') this.#inText = false;
    else if (name === 'r') this.#runDepth--;
    else if (name === 'p') this.#endParagraph();
    else if (name === 'tc') {
      const cell = this.#cells.pop() ?? [];
      const images = this.#cellImages.pop() ?? [];
      this.#rows.at(-1)?.push(cell.join(' '));
      this.#rowImages.at(-1)?.push(...images);
    } else if (name === 'tr') this.#endRow();
  }

  #endParagraph(): void {
    const { text, level, images } = this.#paragraphs.pop()!;
    const isHeading = level !== undefined && level < 9 && this.#cells.length === 0 && text.trim() !== '';
    if (isHeading) this.headings = [...this.headings.slice(0, level), text.trim()];

    const hasText = text.replace(/[|\s]/g, '') !== '';
    if (!hasText && images.length === 0) return;

    if (this.#cells.length > 0) {
      if (hasText) this.#cells.at(-1)!.push(text.trim());
      if (images.length > 0) this.#cellImages.at(-1)!.push(...images);
      return;
    }

    this.#count++;
    const location = this.#location();
    if (hasText) this.#blocks.push({ kind: 'section', section: { text: `${text}\n`, location } });
    for (const relationId of images) this.#pushImage(relationId, location);
  }

  #endRow(): void {
    const text = (this.#rows.pop() ?? []).join(' | ');
    const images = this.#rowImages.pop() ?? [];
    const hasText = text.replace(/[|\s]/g, '') !== '';
    if (!hasText && images.length === 0) return;

    if (this.#cells.length > 0) {
      if (hasText) this.#cells.at(-1)!.push(text.trim());
      if (images.length > 0) this.#cellImages.at(-1)!.push(...images);
      return;
    }

    this.#count++;
    const location = this.#location();
    if (hasText) this.#blocks.push({ kind: 'section', section: { text: `${text}\n`, location } });
    for (const relationId of images) this.#pushImage(relationId, location);
  }

  #location(): Location {
    return {
      kind: 'section',
      headings: this.headings,
      fromParagraph: this.#count,
      toParagraph: this.#count,
    };
  }

  #pushImage(relationId: string, location: Location): void {
    const relation = this.#relations.get(relationId);
    if (!relation) return;
    const part = relation.target;
    this.#blocks.push({
      kind: 'image',
      pending: {
        location,
        load: async () => {
          const size = this.#office.entrySize(part);
          if (size === undefined) return null;
          if (size > this.#context.maxImageBytes) {
            this.#tools.noteTooLarge();
            return null;
          }
          return { data: await this.#office.readBytes(part) };
        },
      },
    });
  }
}

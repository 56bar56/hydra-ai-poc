import { describe, expect, it } from 'vitest';
import { makeDocuments, makeQuestions } from '../bench/generated-library.ts';

const build = (chunkCount: number, after = 0) => [...makeDocuments(chunkCount, after)];

describe('the generated library', () => {
  it('has exactly the asked number of chunks, in documents of different lengths', () => {
    const documents = build(2000);
    expect(documents.flatMap(({ content }) => content.chunks)).toHaveLength(2000);
    expect(new Set(documents.map(({ content }) => content.chunks.length)).size).toBeGreaterThan(2);
  });

  it('is the same every time', () => {
    expect(build(1000)).toEqual(build(1000));
    expect(makeQuestions()).toEqual(makeQuestions());
  });

  it('grows by adding documents, so a larger library contains the smaller one', () => {
    expect([...build(1000), ...build(2000, 1000)]).toEqual(build(2000));
  });

  it('refuses a size that documents cannot fill exactly', () => {
    expect(() => build(1500)).toThrow('1500');
  });

  it('has Hebrew and English text of the length that the library makes', () => {
    const texts = build(1000).flatMap(({ content }) => content.chunks.map(({ text }) => text));
    const hebrew = texts.filter((text) => /[א-ת]{3}/.test(text));
    const english = texts.filter((text) => /[a-z]{3}/i.test(text));
    expect(hebrew.length).toBeGreaterThan(300);
    expect(english.length).toBeGreaterThan(300);
    for (const text of texts) {
      expect(text.length).toBeGreaterThan(1500);
      expect(text.length).toBeLessThanOrEqual(1800);
    }
  });

  it('has questions in both languages, and separate ones of two letters', () => {
    const { ordinary, twoLetters } = makeQuestions();
    for (const questions of [ordinary, twoLetters]) {
      expect(questions.some(({ text }) => /[א-ת]/.test(text))).toBe(true);
      expect(questions.some(({ text }) => /[a-z]/i.test(text))).toBe(true);
    }
    for (const { text } of twoLetters) expect(text).toMatch(/^\p{L}{2}$/u);
  });
});

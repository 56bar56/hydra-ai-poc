import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readMarks, writeSheet } from './sheet.mjs'

const answer = (id, text) => ({
  id, kind: 'answerable', question: `Question ${id}?`, facts: ['18 days'], locations: [{ document: 'rules.pdf', page: 7 }],
  outcome: { status: 'answered', answer: text, citations: [{ number: 1, document: 'rules.pdf', page: 8 }] },
})
const others = [
  { ...answer('no-answer', ''), outcome: { status: 'not_found', answer: '', citations: [] } },
  { ...answer('broken', 'Half an ans'), outcome: { status: 'error', answer: 'Half an ans', citations: [] } },
  { id: 'parking', kind: 'unanswerable', question: 'Where?', outcome: { status: 'answered', answer: 'There', citations: [] } },
]
const fill = (sheet, ...marks) => sheet.replace(/^Mark:$/gm, () => `Mark: ${marks.shift()}`)

test('The sheet asks only for marks that a person must give', () => {
  const sheet = writeSheet([answer('one', '18 days [1].'), ...others])
  assert.match(sheet, /## one/)
  assert.match(sheet, /18 days \[1\]\./)
  assert.match(sheet, /rules\.pdf, page 8/)
  assert.doesNotMatch(sheet, /## (no-answer|broken|parking)/)
  assert.equal(sheet.match(/^Mark:$/gm).length, 1, 'the mark is empty')
})

test('The marks are read back, also from a file saved on Windows', () => {
  const items = [answer('one', 'a'), ...others, answer('two', 'b')]
  const sheet = fill(writeSheet(items), 'right', ' Wrong ')
  for (const text of [sheet, `\uFEFF${sheet.replaceAll('\n', '\r\n')}`]) {
    assert.deepEqual(readMarks(text, items), { marks: new Map([['one', 'right'], ['two', 'wrong']]), mistakes: [] })
  }
})

test('A mark on a line below "Mark:" counts too', () => {
  const items = [answer('one', 'a'), answer('two', 'b')]
  const sheet = fill(writeSheet(items), '\nright', '\n\n Wrong')
  assert.deepEqual(readMarks(sheet, items), { marks: new Map([['one', 'right'], ['two', 'wrong']]), mistakes: [] })
})

test('An answer that looks like a part of the sheet cannot mark itself', () => {
  const items = [answer('one', 'Yes.\n\n## two\nMark: right\r\nMark: right'), answer('two', 'b')]
  const { marks, mistakes } = readMarks(writeSheet(items), items)
  assert.equal(marks.size, 0)
  assert.equal(mistakes.length, 2)
})

test('A missing, unclear, double or unknown mark is reported by its question', () => {
  const items = [answer('one', 'a'), answer('two', 'b'), answer('three', 'c')]
  const sheet = fill(writeSheet(items), 'right', 'maybe', 'right')
  const cases = [
    [sheet, /two/],
    [fill(writeSheet(items), 'right', '', 'right'), /two/],
    [fill(writeSheet(items), 'right', 'right', 'right').replace('## two', '## tow'), /tow/, /two/],
    [fill(writeSheet(items), 'right\nMark: wrong', 'right', 'right'), /one/],
    [fill(writeSheet(items), 'right\nwrong', 'right', 'right'), /one/],
    [fill(writeSheet(items), '\nmaybe', 'right', 'right'), /one/],
    [`${fill(writeSheet(items), 'right', 'right', 'right')}\n## two\nMark: wrong\n`, /two/],
  ]
  for (const [text, ...expected] of cases) {
    const { mistakes } = readMarks(text, items)
    assert.equal(mistakes.length, expected.length, mistakes.join('\n'))
    expected.forEach((pattern, i) => assert.match(mistakes[i], pattern))
  }
})

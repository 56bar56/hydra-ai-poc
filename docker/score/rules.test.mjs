import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { findMistakes, judge, summarise } from './rules.mjs'

const answerable = {
  id: 'vacation',
  kind: 'answerable',
  question: 'How many vacation days?',
  facts: ['18 days'],
  locations: [{ document: 'rules.pdf', page: 7 }, { document: 'data.xlsx', sheet: 'Days' }],
}
const unanswerable = { id: 'parking', kind: 'unanswerable', question: 'Where can I park?' }

const answered = (...citations) => ({ status: 'answered', answer: '18 days [1].', citations, firstWordMs: 1000, totalMs: 2000 })
const notFound = { status: 'not_found', answer: '', citations: [], firstWordMs: 3000, totalMs: 3000 }
const error = { status: 'error', error: 'model_unavailable', answer: '', citations: [], firstWordMs: null, totalMs: 500 }

test('An answer with the right location waits for a person, and is never correct by itself', () => {
  assert.deepEqual(judge(answerable, answered({ document: 'rules.pdf', page: 7 })), {
    result: 'needs_mark', reasons: [], isLocationRight: true,
  })
})

test('The mark of the person decides about an answer with the right location', () => {
  const outcome = answered({ document: 'rules.pdf', page: 7 })
  assert.equal(judge(answerable, outcome, 'right').result, 'correct')
  assert.deepEqual(judge(answerable, outcome, 'wrong'), { result: 'failed', reasons: ['wrong facts'], isLocationRight: true })
})

test('One accepted location among the citations is enough', () => {
  const outcome = answered({ document: 'rules.pdf', page: 1 }, { document: 'data.xlsx', sheet: 'Days' })
  assert.equal(judge(answerable, outcome).isLocationRight, true)
})

test('Right facts without an accepted location fail', () => {
  const others = [
    [],
    [{ document: 'rules.pdf', page: 8 }],
    [{ document: 'other.pdf', page: 7 }],
    [{ document: 'data.xlsx', sheet: '7' }],
  ]
  for (const citations of others) {
    assert.deepEqual(judge(answerable, answered(...citations), 'right'), {
      result: 'failed', reasons: ['wrong location'], isLocationRight: false,
    })
  }
})

test('An answer with a wrong location and wrong facts has both reasons', () => {
  assert.deepEqual(judge(answerable, answered(), 'wrong').reasons, ['wrong location', 'wrong facts'])
})

test('Hebrew names are the same in both ways to write their letters', () => {
  const question = { ...answerable, locations: [{ document: 'a.xlsx', sheet: '\uFB2A' }] }
  assert.equal(judge(question, answered({ document: 'a.xlsx', sheet: '\u05E9\u05C1' })).isLocationRight, true)
})

test('"Not found" fails an answerable question', () => {
  assert.deepEqual(judge(answerable, notFound), { result: 'failed', reasons: ['not found'], isLocationRight: null })
})

test('"Not found" is the only correct result of an unanswerable question', () => {
  assert.equal(judge(unanswerable, notFound).result, 'correct')
  // The app can show a text and then still say "not found", so a person can look at it.
  assert.deepEqual(judge(unanswerable, { ...notFound, answer: 'Maybe' }), {
    result: 'correct', reasons: ['it also showed a text'], isLocationRight: null,
  })
  assert.deepEqual(judge(unanswerable, answered()), { result: 'failed', reasons: ['answered'], isLocationRight: null })
})

test('An error is an error for both kinds, and not "not found"', () => {
  for (const question of [answerable, unanswerable]) {
    assert.deepEqual(judge(question, error), { result: 'error', reasons: ['model_unavailable'], isLocationRight: null })
  }
})

test('The score has both kinds apart, and the median time to the first word without errors', () => {
  const item = (question, outcome, mark) => ({ ...question, outcome, ...judge(question, outcome, mark) })
  const right = { document: 'rules.pdf', page: 7 }
  const slow = { ...answered(right), firstWordMs: 8000 }
  assert.deepEqual(
    summarise([
      item(answerable, answered(right), 'right'),
      item(answerable, slow, 'wrong'),
      item(answerable, error),
      item(unanswerable, notFound),
      item(unanswerable, { ...answered(), firstWordMs: 5000 }),
    ]),
    {
      answerable: { total: 3, correct: 1, failed: 1, error: 1, needs_mark: 0 },
      unanswerable: { total: 2, correct: 1, failed: 1, error: 0, needs_mark: 0 },
      medianFirstWordMs: 4000, // between 3000 and 5000
      timed: 4,
      fast: 4,
    },
  )
})

test('A question with an error or a first word after 15 seconds is not fast', () => {
  const item = (outcome) => ({ ...unanswerable, outcome, ...judge(unanswerable, outcome) })
  const items = [{ ...notFound, firstWordMs: 15_000 }, { ...notFound, firstWordMs: 15_001 }, { ...error, firstWordMs: 10 }]
  assert.equal(summarise(items.map(item)).fast, 1)
})

test('Without any answer there is no median', () => {
  assert.equal(summarise([{ ...unanswerable, outcome: error, ...judge(unanswerable, error) }]).medianFirstWordMs, null)
})

const documents = ['rules.pdf', 'slides.pptx', 'data.xlsx', 'guide.docx']

test('The questions in the repo have no mistakes', async () => {
  const read = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'))
  const names = (await read('../demo/documents.json')).map(({ name }) => name)
  assert.deepEqual(findMistakes(await read('questions.json'), names), [])
})

test('Every kind of location is accepted for its own type of document', () => {
  const locations = [
    { document: 'rules.pdf', page: 7 }, { document: 'slides.pptx', slide: 1 },
    { document: 'data.xlsx', sheet: 'Days' }, { document: 'guide.docx', heading: 'Travel > Overview' },
  ]
  assert.deepEqual(findMistakes([{ ...answerable, locations }, unanswerable], documents), [])
})

test('A mistake in a question is found before anything is asked', () => {
  const cases = [
    [{ ...answerable, id: 'Two words' }, /id/],
    [{ ...answerable, id: undefined }, /id/],
    [{ ...answerable, id: 7 }, /id/],
    [null, /Question 1/],
    [{ ...answerable, locations: [null] }, /locations/],
    [{ ...answerable, kind: 'other' }, /kind/],
    [{ ...answerable, question: ' ' }, /question/],
    [{ ...answerable, facts: [] }, /facts/],
    [{ ...answerable, facts: 'one' }, /facts/],
    [{ ...answerable, locations: [] }, /locations/],
    [{ ...answerable, locations: [{ document: 'other.pdf', page: 1 }] }, /other\.pdf/],
    [{ ...answerable, locations: [{ document: 'rules.pdf', slide: 1 }] }, /page/],
    [{ ...answerable, locations: [{ document: 'rules.pdf', page: '7' }] }, /page/],
    [{ ...answerable, locations: [{ document: 'rules.pdf', page: 7, slide: 7 }] }, /page/],
    [{ ...answerable, locations: [{ document: 'data.xlsx', sheet: '' }] }, /sheet/],
    [{ ...unanswerable, facts: ['one'] }, /unanswerable/],
    [{ ...answerable, fact: 'one' }, /fact/],
  ]
  for (const [question, expected] of cases) {
    const mistakes = findMistakes([question], documents)
    assert.equal(mistakes.length, 1, JSON.stringify(question))
    assert.match(mistakes[0], expected)
  }
  assert.match(findMistakes([unanswerable, unanswerable], documents)[0], /parking.*twice/)
  assert.equal(findMistakes([], documents).length, 1)
  assert.equal(findMistakes({}, documents).length, 1)
})

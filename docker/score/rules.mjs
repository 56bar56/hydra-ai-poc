// The rules of the score. They need no model and no running app, see rules.test.mjs.

/** The target for the first word on the demo computer, see issue #37. */
export const FAST_MS = 15_000

/** Where a document can be cited, by the end of its name. */
const PLACES = { pdf: 'page', pptx: 'slide', xlsx: 'sheet', docx: 'heading', md: 'heading' }

/** A location as the app sends it, in the form of the test questions. Text files have headings, which the app calls sections. */
export const toPlace = ({ kind, value }) => ({ [kind === 'section' ? 'heading' : kind]: value })

/** For people: "rules.pdf, page 7". */
export function describeLocation(location) {
  const place = Object.values(PLACES).find((name) => location[name] !== undefined)
  return `${location.document}, ${place} ${location[place]}`
}

/** Hebrew letters with points can be written in two ways that look the same. */
const plain = (value) => String(value).normalize('NFC').trim()

function isSamePlace(a, b) {
  return (
    plain(a.document) === plain(b.document) &&
    Object.values(PLACES).some((place) => a[place] !== undefined && b[place] !== undefined && plain(a[place]) === plain(b[place]))
  )
}

/**
 * Judges what the app did with a question. `mark` is what a person wrote about the facts, "right" or "wrong".
 * Without it, an answer to an answerable question is at best "needs_mark", because only a person judges facts.
 */
export function judge(question, outcome, mark) {
  const { status, citations } = outcome
  if (status === 'error') return { result: 'error', reasons: [outcome.error], isLocationRight: null }
  if (question.kind === 'unanswerable') {
    if (status === 'not_found') {
      // The model can write something, search again and then find nothing.
      return { result: 'correct', reasons: outcome.answer ? ['it also showed a text'] : [], isLocationRight: null }
    }
    return { result: 'failed', reasons: ['answered'], isLocationRight: null }
  }
  if (status === 'not_found') return { result: 'failed', reasons: ['not found'], isLocationRight: null }

  const isLocationRight = citations.some((cited) => question.locations.some((accepted) => isSamePlace(cited, accepted)))
  const reasons = [...(isLocationRight ? [] : ['wrong location']), ...(mark === 'wrong' ? ['wrong facts'] : [])]
  if (reasons.length > 0) return { result: 'failed', reasons, isLocationRight }
  return { result: mark === 'right' ? 'correct' : 'needs_mark', reasons, isLocationRight }
}

const isText = (value) => typeof value === 'string' && value.trim() !== ''
const FIELDS = ['id', 'kind', 'question', 'facts', 'locations']

/** What is wrong with the test questions, in words for the person who writes them. `documents` are the names in the list. */
export function findMistakes(questions, documents) {
  if (!Array.isArray(questions) || questions.length === 0) return ['The file must be a list with at least one question.']
  const ids = new Set()
  return questions.flatMap((question, index) => {
    const id = question?.id
    if (typeof id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) return [`Question ${index + 1}: "id" must have only a-z, 0-9 and single hyphens.`]
    if (ids.has(id)) return [`${id}: this id is there twice.`]
    ids.add(id)
    return mistakesIn(question, documents).map((mistake) => `${id}: ${mistake}`)
  })
}

function mistakesIn(question, documents) {
  const { kind, facts, locations } = question
  const unknown = Object.keys(question).filter((field) => !FIELDS.includes(field))
  if (unknown.length > 0) return [`there is no field "${unknown.join('", "')}".`]
  if (!isText(question.question)) return ['"question" must have a text.']
  if (kind === 'unanswerable') {
    return facts || locations ? ['an unanswerable question has no "facts" and no "locations".'] : []
  }
  if (kind !== 'answerable') return ['"kind" must be "answerable" or "unanswerable".']
  const mistakes = []
  if (!Array.isArray(facts) || facts.length === 0 || !facts.every(isText)) mistakes.push('"facts" must be a list of texts.')
  if (!Array.isArray(locations) || locations.length === 0 || !locations.every((item) => item && isText(item.document))) {
    return [...mistakes, '"locations" must be a list of accepted locations, each with its document.']
  }
  return [...mistakes, ...locations.flatMap((location) => mistakesInLocation(location, documents))]
}

function mistakesInLocation({ document, ...places }, documents) {
  if (!documents.some((name) => plain(name) === plain(document))) return [`"${document}" is not in docker/demo/documents.json.`]
  const place = PLACES[document.trim().split('.').pop().toLowerCase()]
  const value = places[place]
  const isNumber = place === 'page' || place === 'slide'
  if (Object.keys(places).length === 1 && (isNumber ? Number.isInteger(value) && value > 0 : isText(value))) return []
  return [`the location in "${document}" must have only a "${place}", which is a ${isNumber ? 'number from 1' : 'text'}.`]
}

/** Counts judged questions. Each one has its `kind`, `outcome` and `result`. */
export function summarise(judged) {
  const count = (kind) => {
    const results = judged.filter((item) => item.kind === kind).map(({ result }) => result)
    const having = (result) => results.filter((item) => item === result).length
    return {
      total: results.length,
      correct: having('correct'),
      failed: having('failed'),
      error: having('error'),
      needs_mark: having('needs_mark'),
    }
  }
  const times = judged.filter(({ result }) => result !== 'error').map(({ outcome }) => outcome.firstWordMs)
  return {
    answerable: count('answerable'),
    unanswerable: count('unanswerable'),
    medianFirstWordMs: median(times),
    timed: times.length,
    fast: times.filter((time) => time <= FAST_MS).length,
  }
}

function median(numbers) {
  if (numbers.length === 0) return null
  const sorted = numbers.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

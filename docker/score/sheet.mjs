// The sheet where a person marks the facts of the answers, and reading it back.
import { describeLocation } from './rules.mjs'

const INTRODUCTION = `# Mark the facts

After each \`Mark:\` below, write \`right\` or \`wrong\`.

- **right:** the answer has every fact in the list, in any words or language, and says nothing false.
- **wrong:** a fact is missing or different, or the answer adds something false.

Judge only the facts. The script checks the cited location by itself.
`

/** Only an answer to an answerable question has facts to judge. */
const needsMark = ({ kind, outcome }) => kind === 'answerable' && outcome.status === 'answered'

const oneLine = (text) => text.replace(/\s+/g, ' ').trim()
/** Every line starts with ">", so that nothing in an answer can look like a part of the sheet. */
const quoted = (text) => text.trim().split(/\r\n|[\n\r\u2028\u2029]/).map((line) => `> ${line}`).join('\n')

export function writeSheet(items) {
  const parts = items.filter(needsMark).map(({ id, question, facts, outcome }) => {
    const cited = outcome.citations.map((citation) => `- [${citation.number}] ${oneLine(describeLocation(citation))}`)
    return `## ${id}

**Question:** ${oneLine(question)}

**Facts that must appear:**

${facts.map((fact) => `- ${oneLine(fact)}`).join('\n')}

**Answer:**

${quoted(outcome.answer)}

**Cited:**

${cited.join('\n') || '- nothing'}

Mark:
`
  })
  return [INTRODUCTION, ...parts].join('\n')
}

/** The marks by the ID of their question, and what a person must still fix in the sheet. */
export function readMarks(text, items) {
  const expected = items.filter(needsMark).map(({ id }) => id)
  const found = new Map()
  const mistakes = []
  let id
  let isBelowMark = false
  // Two marks for one answer are joined, so they are reported and not chosen from.
  const addMark = (mark) => found.set(id, [found.get(id), mark.trim().toLowerCase()].filter(Boolean).join(' and '))
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      id = line.slice(3).trim()
      isBelowMark = false
      if (!expected.includes(id)) mistakes.push(`${id}: there is no such answer to mark.`)
      else if (found.has(id)) {
        mistakes.push(`${id}: it is there twice.`)
        id = undefined // its mark does not count
      } else found.set(id, '')
    } else if (id && /^mark:/i.test(line)) {
      isBelowMark = true
      addMark(line.slice(5))
    } else if (id && isBelowMark && (!found.get(id) || /^\s*(right|wrong)\s*$/i.test(line))) {
      addMark(line) // People also write the mark on a line below.
    }
  }
  const marks = new Map()
  for (const item of expected) {
    const mark = found.get(item)
    if (mark === 'right' || mark === 'wrong') marks.set(item, mark)
    else mistakes.push(`${item}: write "right" or "wrong" after "Mark:"${mark ? `, and not "${mark}"` : ''}.`)
  }
  return { marks, mistakes }
}

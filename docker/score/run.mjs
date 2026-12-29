// The two steps of the score: asking the questions, and scoring them after a person marked the facts.
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, totalmem } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { ask, findDocuments, getModel, logIn, NO_MODEL, Problem } from './app.mjs'
import { describeLocation, FAST_MS, findMistakes, judge, summarise } from './rules.mjs'
import { readMarks, writeSheet } from './sheet.mjs'

const git = (...args) => execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' }).trim()
const seconds = (ms) => (ms === null ? '-' : `${(ms / 1000).toFixed(1)} s`)
const gigabytes = (bytes) => `${Math.round(bytes / 2 ** 30)} GB`

/** Docker on a Mac has only a part of the computer, and the model runs there. */
function describeComputer() {
  const computer = `${cpus()[0]?.model.trim() ?? 'unknown processor'}, ${gigabytes(totalmem())}, ${platform()} ${arch()}`
  try {
    const format = '{{.NCPU}} {{.MemTotal}}'
    const docker = execFileSync('docker', ['info', '--format', format], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const [processors, memory] = docker.trim().split(' ')
    return `${computer}. Docker has ${processors} processors and ${gigabytes(memory)}`
  } catch {
    return computer // Docker can run on another computer
  }
}

/**
 * Asks the questions one at a time and returns the folder with the results. `listed` is the list of demo
 * documents, and `timeout` is for each question, in milliseconds.
 */
export async function askTheApp({ questions, listed, results, timeout, log }) {
  const mistakes = findMistakes(questions, listed.map(({ name }) => name))
  if (mistakes.length > 0) throw new Problem(`Nothing was asked, because the test questions have mistakes:\n- ${mistakes.join('\n- ')}`)
  const browser = await logIn()
  const model = await getModel(browser)
  const documents = await findDocuments(browser, listed)

  const date = new Date().toISOString()
  const run = {
    date,
    commit: git('rev-parse', 'HEAD'),
    hasLocalChanges: git('status', '--porcelain') !== '',
    model,
    computer: describeComputer(),
    documents: documents.map(({ name, version, sha256 }) => ({ name, version, sha256 })),
    hasChanged: false,
    questions: [],
  }
  const folder = join(results, date.slice(0, 19).replaceAll(':', '-'))
  await mkdir(folder, { recursive: true })
  const file = join(folder, 'answers.json')
  const save = async () => {
    await writeFile(`${file}.part`, `${JSON.stringify(run, null, 2)}\n`)
    await rename(`${file}.part`, file)
  }
  log(`Asking ${questions.length} questions about ${documents.length} documents. Model: ${model}`)
  for (const [index, question] of questions.entries()) {
    const askedAt = new Date().toISOString()
    const outcome = await ask(browser, question.question, documents, timeout)
    const judged = { ...question, outcome, ...judge(question, outcome) }
    run.questions.push(judged)
    // Saved after each question, because a run can take an hour.
    // The next save has everything again, so a failure, such as a file that is open on Windows, does not end the run.
    await save().catch((error) => log(`The answers could not be saved, which is tried again later: ${error.message}`))
    const times = `first word ${seconds(outcome.firstWordMs)}, total ${seconds(outcome.totalMs)}`
    log(`${index + 1}/${questions.length}  ${question.id}: ${describeResult(judged)} (${times})`)
    if (outcome.error === NO_MODEL) log(`     To see why, run: docker compose logs --since ${askedAt} ollama`)
  }
  run.hasChanged = await hasChanged(browser, listed, run)
  if (run.hasChanged) log('The model or the demo documents changed during the run, so its score does not count.')
  for (let i = 1; ; i++) {
    try {
      await save()
      break
    } catch (error) {
      if (i === 5) throw error
      await sleep(1000)
    }
  }
  await writeFile(join(folder, 'marks.md'), writeSheet(run.questions))
  return folder
}

async function hasChanged(browser, listed, { model, documents }) {
  try {
    const now = await findDocuments(browser, listed)
    return (await getModel(browser)) !== model || now.some(({ version }, index) => version !== documents[index].version)
  } catch {
    return true // a document is gone, or an online model was chosen
  }
}

function describeResult({ result, reasons }) {
  if (result === 'needs_mark') return 'right location, a person must mark the facts'
  return [result.toUpperCase(), reasons.join(', ')].filter(Boolean).join(', ')
}

/** Reads the marked sheet in the folder of a run, writes the final score there and returns it. */
export async function scoreTheRun(folder) {
  const read = (name) =>
    readFile(join(folder, name), 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error
      throw new Problem(`There is no ${name} in ${folder}. The run did not finish, or this is another folder.`)
    })
  const sheet = await read('marks.md')
  const run = JSON.parse(await read('answers.json'))
  const { marks, mistakes } = readMarks(sheet, run.questions)
  if (mistakes.length > 0) throw new Problem(`There is no score yet. Correct this in ${join(folder, 'marks.md')}:\n- ${mistakes.join('\n- ')}`)
  const questions = run.questions.map((item) => ({ ...item, ...judge(item, item.outcome, marks.get(item.id)) }))
  const score = describeScore({ ...run, questions })
  await writeFile(join(folder, 'score.md'), score)
  return score
}

/** The score has no answers, so it can be published. */
function describeScore({ date, commit, hasLocalChanges, hasChanged, model, computer, documents, questions }) {
  const { answerable, unanswerable, medianFirstWordMs, timed, fast } = summarise(questions)
  const row = (name, { total, correct, failed, error }) => `| ${name} | ${correct} of ${total} | ${failed} | ${error} |`
  const cell = (text) => String(text).replaceAll('|', '\\|').replace(/\s+/g, ' ')
  const locationCell = { true: 'right', false: 'wrong', null: '-' }
  const warning = hasChanged ? '\n**The model or the demo documents changed during the run, so this score does not count.**\n' : ''
  return `# Score
${warning}
| Questions | Correct | Failed | Error |
|---|---|---|---|
${row('Answerable', answerable)}
${row('Unanswerable', unanswerable)}

Median time to the first word: ${seconds(medianFirstWordMs)}, from ${timed} of ${questions.length} questions. Questions with an error are left out.

First word within ${FAST_MS / 1000} seconds: ${fast} of ${questions.length} questions.

| Run | |
|---|---|
| Date | ${date} |
| Commit | ${commit}${hasLocalChanges ? ', with local changes' : ''} |
| Model | ${cell(model)} |
| Computer | ${cell(computer)} |

| Document | Version in the library | Checksum |
|---|---|---|
${documents.map(({ name, version, sha256 }) => `| ${cell(name)} | ${version ?? '-'} | \`${sha256}\` |`).join('\n')}

| Question | Kind | Result | Reason | Location | Cited | First word | Total | Prompt tokens |
|---|---|---|---|---|---|---|---|---|
${questions
  .map(({ id, kind, result, reasons, isLocationRight, outcome }) => {
    const cited = outcome.citations.map(describeLocation).join('; ') || '-'
    const cells = [id, kind, result, reasons.join(', ') || '-', locationCell[isLocationRight], cited, seconds(outcome.firstWordMs), seconds(outcome.totalMs), outcome.promptTokens ?? '-']
    return `| ${cells.map(cell).join(' | ')} |`
  })
  .join('\n')}
`
}

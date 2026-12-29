// Asks the running app the test questions of questions.json. See README.md:
//
//   node --env-file=.env docker/score/ask.mjs
import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { Problem } from './app.mjs'
import { askTheApp } from './run.mjs'

const read = async (path) => JSON.parse(await readFile(join(import.meta.dirname, path), 'utf8'))

try {
  const folder = await askTheApp({
    questions: await read('questions.json'),
    listed: await read('../demo/documents.json'),
    results: join(import.meta.dirname, 'results'),
    timeout: 10 * 60_000, // the web server also stops after 10 minutes
    log: console.log,
  })
  const path = relative(process.cwd(), folder)
  console.log(`\nThis is not the score yet. Mark the facts in ${join(path, 'marks.md')} and then run:\n\n  node docker/score/score.mjs "${path}"`)
} catch (error) {
  console.error(error instanceof Problem ? error.message : error)
  process.exitCode = 1
}

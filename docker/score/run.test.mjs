// Asks and scores against a small stand-in for the app and its login server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'

const RULES = 'Every employee gets 18 vacation days.'
const checksum = (text) => createHash('sha256').update(text).digest('hex')
const listed = [{ name: 'rules.pdf', sha256: checksum(RULES).toUpperCase() }] // PowerShell writes it in capitals

const question = (id, text) => ({ id, kind: 'answerable', question: text, facts: ['18 days'], locations: [{ document: 'rules.pdf', page: 7 }] })
const good = question('good', 'good?')

let library, models, asked, answers, onAsked, session
beforeEach(() => {
  asked = []
  onAsked = () => {}
  session = 'one'
  models = { current: 'Small', local: ['Small'], online: ['Far away'], canLimitDocuments: true }
  library = [
    { id: 'private', name: 'private.pdf', status: 'ready', version: 1, content: 'Private' },
    { id: 'rules', name: 'rules.pdf', status: 'ready', version: 2, content: RULES },
  ]
  const citation = { number: 1, documentId: 'rules', documentName: 'rules.pdf', location: { kind: 'page', value: '7' }, passage: RULES, quote: 'A long quote' }
  answers = {
    'good?': [['delta', { text: ' ' }], ['delta', { text: '18 days ' }], ['citation', citation], ['delta', { text: '[1]' }], ['done', { found: true, inputTokens: 3796, outputTokens: 27 }]],
    'none?': [['done', { found: false }]],
    'broken?': [['delta', { text: 'Hal' }], ['error', { code: 'model_unavailable' }]],
    'cut?': [['delta', { text: 'Hal' }]],
    'slow?': [['delta', { text: 'Hal' }], null],
  }
})

const isLoggedIn = (request) => request.headers.cookie?.includes(`login=dana-${session}`)
const app = createServer(async (request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://localhost')
  const json = (value) => response.setHeader('content-type', 'application/json').end(JSON.stringify(value))
  if (pathname === '/callback') {
    return response.writeHead(302, { location: '/', 'set-cookie': `login=${searchParams.get('name')}-${session}; Path=/` }).end()
  }
  if (!isLoggedIn(request)) {
    if (pathname.startsWith('/api/')) return response.writeHead(401).end()
    return response.writeHead(302, { location: `${origin(loginServer)}/login` }).end()
  }
  if (pathname === '/') return response.end('<title>App</title>')
  if (pathname === '/api/models') return json(models)
  if (pathname === '/api/documents') return json(library.map((document) => ({ ...document, content: undefined })))
  const file = library.find(({ id }) => pathname === `/api/documents/${id}/content`)
  if (file) return response.end(file.content)
  let body = ''
  for await (const chunk of request) body += chunk
  asked.push(JSON.parse(body))
  onAsked()
  const events = answers[JSON.parse(body).messages.at(-1).content]
  if (!events) return response.writeHead(500).end()
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const event of events) {
    if (!event) return // never ends
    response.write(`event: ${event[0]}\ndata: ${JSON.stringify(event[1])}\n\n`)
  }
  response.end()
})
const loginServer = createServer(async (request, response) => {
  if (request.method === 'GET') return response.end(`<form action="${origin(loginServer)}/login?a=1&amp;b=2" method="post">`)
  let body = ''
  for await (const chunk of request) body += chunk
  const { username, password } = Object.fromEntries(new URLSearchParams(body))
  if (password !== 'secret') return response.end('Wrong password')
  response.writeHead(302, { location: `${origin(app)}/callback?name=${username}` }).end()
})
const origin = (server) => `http://localhost:${server.address().port}`
for (const server of [app, loginServer]) await new Promise((resolve) => server.listen(0, 'localhost', resolve))
Object.assign(process.env, { UI_PORT: app.address().port, LOGIN_PORT: loginServer.address().port, DEMO_PASSWORD: 'secret', LOGIN_ISSUER: '' })
const { askTheApp, scoreTheRun } = await import('./run.mjs') // after the ports are known

const folder = await mkdtemp(join(tmpdir(), 'score-'))
after(async () => {
  for (const server of [app, loginServer]) server.close().closeAllConnections()
  await rm(folder, { recursive: true })
})
let runs = 0
const lines = []
const log = (line) => lines.push(line)
const run = async (questions, options) => {
  const results = join(folder, String(++runs))
  return askTheApp({ questions, listed, results, log, timeout: 5000, ...options })
}
const saved = async (path) => JSON.parse(await readFile(join(path, 'answers.json'), 'utf8'))

test('Each question is asked in a new chat, about the demo documents only', async () => {
  await run([good, question('none', 'none?')])
  assert.deepEqual(asked, [
    { messages: [{ role: 'user', content: 'good?' }], documentIds: ['rules'] },
    { messages: [{ role: 'user', content: 'none?' }], documentIds: ['rules'] },
  ])
})

test('The result has the answer, the citations, the check of the location, the times and what was scored', async () => {
  const result = await saved(await run([good]))
  const [item] = result.questions
  assert.equal(item.outcome.answer, '18 days [1]')
  assert.deepEqual(item.outcome.citations, [{ number: 1, document: 'rules.pdf', page: '7' }])
  assert.equal(item.isLocationRight, true)
  assert.equal(item.result, 'needs_mark')
  assert.equal(item.outcome.promptTokens, 3796)
  assert(item.outcome.firstWordMs > 0 && item.outcome.firstWordMs <= item.outcome.totalMs)
  assert(Math.abs(Date.now() - new Date(result.date)) < 60_000)
  assert.match(result.commit, /^[0-9a-f]{40}$/)
  assert.equal(typeof result.hasLocalChanges, 'boolean')
  assert.equal(result.model, 'Small')
  assert(result.computer.length > 0)
  assert.deepEqual(result.documents, [{ name: 'rules.pdf', version: 2, sha256: checksum(RULES) }])
})

test('The results do not have the quotes and passages of the documents', async () => {
  const path = await run([good])
  for (const file of ['answers.json', 'marks.md']) {
    assert.doesNotMatch(await readFile(join(path, file), 'utf8'), /A long quote|Every employee/)
  }
})

test('An error, a timeout or a cut answer is an error of that question, and the others still run', async () => {
  const names = ['broken', 'cut', 'slow', 'refused', 'none', 'good']
  const { questions } = await saved(await run(names.map((name) => question(name, `${name}?`)), { timeout: 300 }))
  assert.deepEqual(questions.map(({ id, result }) => [id, result]), [
    ['broken', 'error'], ['cut', 'error'], ['slow', 'error'], ['refused', 'error'], ['none', 'failed'], ['good', 'needs_mark'],
  ])
  assert.deepEqual(questions.slice(0, 4).map(({ reasons }) => reasons[0]), [
    'the app reported model_unavailable', 'the answer stopped before its end',
    'no complete answer within 0.3 seconds', 'the app answered 500',
  ])
})

test('A model that stopped answering is explained with the command that shows its log', async () => {
  lines.length = 0
  await run([question('none', 'none?'), question('cut', 'cut?')])
  assert(!lines.some((line) => line.includes('logs')))
  const before = Date.now()
  let askedAt
  onAsked = () => (askedAt = Date.now())
  await run([question('broken', 'broken?')])
  const [, since] = /docker compose logs --since (\S+) ollama/.exec(lines.join('\n'))
  // A fixed time, because the person can run the command long after the question.
  assert(new Date(since) >= before && new Date(since) <= askedAt, since)
})

test('A login that ends during the run is renewed, and the question is asked again', async () => {
  onAsked = () => (session = 'two')
  const { questions } = await saved(await run([good, { ...good, id: 'second' }]))
  assert.deepEqual(questions.map(({ result }) => result), ['needs_mark', 'needs_mark'])
})

test('A change of the model or the documents during the run is in the score', async () => {
  const parking = { id: 'parking', kind: 'unanswerable', question: 'none?' }
  assert.doesNotMatch(await scoreTheRun(await run([parking])), /changed during the run/)
  onAsked = () => (models.current = 'Other')
  assert.match(await scoreTheRun(await run([parking])), /changed during the run/)
  models.current = 'Small'
  onAsked = () => (library = [])
  assert.match(await scoreTheRun(await run([parking])), /changed during the run/)
})

test('A save that fails does not end the run', async () => {
  const results = join(folder, 'blocked')
  let path
  onAsked = () => {
    // A folder with the name of the file makes the save fail, until the second question.
    path ??= join(results, readdirSync(results)[0], 'answers.json')
    if (asked.length === 1) mkdirSync(join(path, 'in-use'), { recursive: true })
    else rmSync(path, { recursive: true })
  }
  const { questions } = await saved(await run([good, { ...good, id: 'second' }], { results }))
  assert.equal(questions.length, 2)
  assert(lines.some((line) => line.includes('could not be saved')))
})

test('What was answered is kept when the run is stopped in the middle', async () => {
  const results = join(folder, 'stopped')
  const stop = (line) => {
    if (line.includes('none')) throw new Error('stopped')
  }
  await assert.rejects(run([good, question('none', 'none?')], { results, log: stop }), /stopped/)
  const [name] = await readdir(results)
  assert.equal((await saved(join(results, name))).questions[0].id, 'good')
  await assert.rejects(scoreTheRun(join(results, name)), /marks\.md/)
})

test('A missing, changed or unready demo document stops the run by its name', async () => {
  const [other, rules] = library
  const cases = [
    [[other], /rules\.pdf.*not in the library/s],
    [[other, { ...rules, content: 'New' }], /rules\.pdf.*other content/s],
    [[other, { ...rules, status: 'processing' }], /rules\.pdf.*processing/s],
  ]
  for (const [documents, expected] of cases) {
    library = documents
    await assert.rejects(run([good]), expected)
  }
  assert.deepEqual(asked, [])
})

test('A demo document that has another name in the library is found by its content', async () => {
  library[1].name = 'renamed.pdf'
  const { questions } = await saved(await run([good]))
  assert.equal(questions[0].isLocationRight, true)
})

test('An online model or an agent that ignores the choice of documents stops the run', async () => {
  models.current = 'Far away'
  await assert.rejects(run([good]), /online/)
  models = { ...models, current: 'Small', canLimitDocuments: undefined }
  await assert.rejects(run([good]), /choice of documents/)
  assert.deepEqual(asked, [])
})

test('A wrong password or a mistake in a question stops the run', async () => {
  process.env.DEMO_PASSWORD = 'wrong'
  await assert.rejects(run([good]), /could not log in/).finally(() => (process.env.DEMO_PASSWORD = 'secret'))
  await assert.rejects(run([{ ...good, facts: [] }]), /good: "facts"/)
  assert.deepEqual(asked, [])
})

test('The marked sheet becomes the final score', async () => {
  const path = await run([good, question('none', 'none?'), { id: 'parking', kind: 'unanswerable', question: 'none?' }])
  await assert.rejects(scoreTheRun(path), /good/)
  const old = await saved(path)
  delete old.questions[2].outcome.promptTokens // as in runs from before it was recorded
  await writeFile(join(path, 'answers.json'), JSON.stringify(old))
  const sheet = join(path, 'marks.md')
  await writeFile(sheet, (await readFile(sheet, 'utf8')).replace(/^Mark:$/m, 'Mark: right'))
  const score = await scoreTheRun(path)
  assert.equal(await readFile(join(path, 'score.md'), 'utf8'), score)
  assert.match(score, /Answerable \| 1 of 2/)
  assert.match(score, /Unanswerable \| 1 of 1/)
  assert.match(score, /Small/)
  assert.match(score, /\| Prompt tokens \|\n/)
  assert.match(score, /\| good \|.*\| 3796 \|\n/)
  assert.match(score, /\| parking \|.*\| - \|\n/, 'an old run has no number')
  assert.doesNotMatch(score, /18 days/, 'the score can be published, so it has no answers')
})

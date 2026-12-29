// What the score needs from the running app: log in, find the demo documents, and ask one question.
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { readServerEvents } from '../../barbot/src/api/serverEvents.ts'
import { APP, Browser } from '../browser.mjs'
import { toPlace } from './rules.mjs'

/** An error whose message is for the person who runs the command. */
export class Problem extends Error {}

const LOAD = 'docker compose --profile demo up -d'

export async function logIn() {
  if (process.env.LOGIN_ISSUER) {
    throw new Problem('The score needs the login server that is included, and LOGIN_ISSUER in .env names another one.')
  }
  if (!process.env.DEMO_PASSWORD) throw new Problem('Set DEMO_PASSWORD, for example with node --env-file=.env')
  const browser = new Browser()
  let page
  try {
    page = await browser.logIn('dana')
  } catch (error) {
    throw new Problem(`The login did not work at ${APP}. Is the app running? Start it with ${LOAD}\n${error.cause?.message || error.message}`)
  }
  if (new URL(page.address).origin !== APP || page.status !== 200) {
    throw new Problem(
      'dana could not log in. If DEMO_PASSWORD in .env was changed, run docker compose up -d --force-recreate login-server login',
    )
  }
  return browser
}

async function getJson(browser, path) {
  const response = await browser.fetch(`${APP}/api${path}`)
  if (!response.ok) throw new Problem(`The app answered ${response.status} to ${path}.`)
  return response.json()
}

/** The name of the model in use. The app is for a closed network, so an online model is not scored. */
export async function getModel(browser) {
  const { current, online, canLimitDocuments } = await getJson(browser, '/models')
  if (online.includes(current)) {
    throw new Problem(`${current} is an online model. Choose a local one with the button at the top of the app.`)
  }
  if (!canLimitDocuments) {
    throw new Problem('The agent does not support the choice of documents for a question, so it would search everything.')
  }
  return current
}

/** Finds the documents of the list by their content, because the library can have them under another name. */
export async function findDocuments(browser, listed) {
  const library = await getJson(browser, '/documents')
  const checksums = new Map()
  const checksum = async ({ id }) => {
    if (!checksums.has(id)) {
      const response = await browser.fetch(`${APP}/api/documents/${id}/content`)
      const data = Buffer.from(await response.arrayBuffer())
      checksums.set(id, response.ok ? createHash('sha256').update(data).digest('hex') : null) // the original can be gone
    }
    return checksums.get(id)
  }

  const documents = []
  const missing = []
  for (const { name, sha256: written } of listed) {
    const sha256 = written.toLowerCase()
    const isNamed = (document) => document.name.normalize('NFC') === name.normalize('NFC')
    let found
    // The ones with the same name first, so that usually nothing else is downloaded.
    for (const document of library.toSorted((a, b) => isNamed(b) - isNamed(a))) {
      if (document.status === 'ready' && (await checksum(document)) === sha256) {
        found = document
        break
      }
    }
    if (found) {
      documents.push({ id: found.id, name, version: found.version ?? null, sha256 })
      continue
    }
    const sameName = library.find(isNamed)
    if (!sameName) missing.push(`"${name}" is not in the library`)
    else if (sameName.status !== 'ready') missing.push(`"${name}" is not ready, its status is ${sameName.status}`)
    else missing.push(`"${name}" has other content than the document in the list`)
  }
  if (missing.length > 0) {
    throw new Problem(`Nothing was asked, because demo documents are missing:\n- ${missing.join('\n- ')}\nLoad them with ${LOAD}`)
  }
  return documents
}

/** Asks one question in a new chat. A failure is a part of the outcome, so that the other questions still run. */
export async function ask(browser, question, documents, timeout) {
  const outcome = await askOnce(browser, question, documents, timeout)
  if (outcome.error !== LOGGED_OUT) return outcome
  try {
    Object.assign(browser, await logIn())
  } catch {
    return outcome // the next question tries to log in again
  }
  return askOnce(browser, question, documents, timeout)
}

const LOGGED_OUT = 'the app answered 401'
export const NO_MODEL = 'the app reported model_unavailable'

async function askOnce(browser, question, documents, timeout) {
  const outcome = { status: 'error', answer: '', citations: [], firstWordMs: null, totalMs: 0, promptTokens: null }
  const names = new Map(documents.map(({ id, name }) => [id, name]))
  const signal = AbortSignal.timeout(timeout)
  const start = performance.now()
  const passed = () => Math.round((performance.now() - start) * 10) / 10
  const fail = (error) => ({ ...outcome, status: 'error', error, totalMs: passed() })
  try {
    const response = await browser.fetch(`${APP}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: question }], documentIds: [...names.keys()] }),
      signal,
    })
    if (!response.ok) return fail(`the app answered ${response.status}`)
    for await (const { event, data } of readServerEvents(response.body, signal)) {
      const value = JSON.parse(data)
      if (event === 'delta') {
        outcome.answer += value.text
        if (value.text.trim() !== '') outcome.firstWordMs ??= passed()
      } else if (event === 'citation') {
        // Without the quote and the passage, because the results must not hold long quotes.
        const { number, documentId, documentName, location } = value
        outcome.citations.push({ number, document: names.get(documentId) ?? documentName, ...toPlace(location) })
      } else if (event === 'error') {
        return fail(`the app reported ${value.code}`)
      } else if (event === 'done') {
        outcome.totalMs = passed()
        outcome.promptTokens = value.inputTokens ?? null // of all model calls for this question
        // Without a text, the first thing that the person sees is that nothing was found.
        outcome.firstWordMs ??= outcome.totalMs
        return { ...outcome, answer: outcome.answer.trim(), status: value.found ? 'answered' : 'not_found' }
      }
    }
  } catch (error) {
    if (error.cause?.code === 'UND_ERR_BODY_TIMEOUT') return fail('nothing arrived for 5 minutes')
    if (!signal.aborted) return fail(`the connection failed: ${error.cause?.message || error.message}`)
  }
  return fail(signal.aborted ? `no complete answer within ${timeout / 1000} seconds` : 'the answer stopped before its end')
}

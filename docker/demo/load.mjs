// Puts the documents of documents.json in the library, and waits until they are ready. It runs in Docker:
//
//   docker compose --profile demo up -d
//
// It logs in and uploads like a person in the browser. The library knows a file by its content, so uploading
// it again adds nothing, and starts a document that failed again.
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

const FILES = '/demo-files' // a volume, so that later runs need no internet
const APP = new URL(`http://localhost:${process.env.UI_PORT}`).origin
const LOGIN_SERVER = new URL(`http://localhost:${process.env.LOGIN_PORT}`).origin
const READY_WITHIN = 60 * 60_000
const DOWNLOAD_PAUSE = Number(process.env.DOWNLOAD_PAUSE_SECONDS ?? 10) * 1000 // Zenodo asks for 10 seconds
const REASONS = {
  password_protected: 'it is protected with a password',
  unreadable: 'its text could not be read',
  internal: 'the MCP server had an error, see docker compose logs mcp-server',
  unsupported_type: 'files of this type cannot be uploaded',
  too_large: 'it is too large',
}

/** An error whose message is for the person who runs the command. */
class Problem extends Error {}

/** The login works only at the addresses that the browser uses, so they must lead to the containers here too. */
async function forward(port, host, hostPort) {
  const server = createServer((from) => {
    const to = connect(hostPort, host)
    from.on('error', () => to.destroy()).pipe(to)
    to.on('error', () => from.destroy()).pipe(from)
  })
  await new Promise((resolve, reject) => server.on('error', reject).listen(Number(port), 'localhost', resolve))
  server.unref()
}

const cookies = new Map()

async function call(address, init) {
  const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
  const response = await fetch(address, { redirect: 'manual', ...init, headers: { cookie } })
  for (const line of response.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)
    if (value === '' || /max-age=0/i.test(line)) cookies.delete(name)
    else cookies.set(name, value)
  }
  return response
}

/** Opens a page and follows its redirects. Their addresses have one-time codes, so they are never shown. */
async function open(address, init) {
  let response = await call(address, init)
  for (let i = 0; response.status >= 300 && response.status < 400; i++) {
    if (i === 10) throw new Problem('The login failed: too many redirects.')
    address = new URL(response.headers.get('location'), address).href
    response = await call(address)
  }
  return { origin: new URL(address).origin, status: response.status, html: await response.text() }
}

/** The app was started just before, so it may need a moment. */
async function openApp() {
  for (let i = 0; ; i++) {
    const page = await open(APP).catch((error) => {
      if (error instanceof Problem || i >= 60) throw error
    })
    if (page && (page.status < 500 || i >= 60)) return page
    await sleep(1000)
  }
}

async function logIn() {
  const page = await openApp()
  const action = /<form[^>]*action="([^"]+)"/.exec(page.html)?.[1].replaceAll('&amp;', '&')
  if (page.origin !== LOGIN_SERVER || !action) {
    throw new Problem('The login page did not open. See docker compose logs login login-server')
  }
  const body = new URLSearchParams({ username: 'dana', password: process.env.DEMO_PASSWORD })
  const { origin, status } = await open(action, { method: 'POST', body })
  if (origin !== APP || status !== 200) {
    throw new Problem(
      'dana could not log in. If DEMO_PASSWORD in .env was changed, run docker compose up -d --force-recreate login-server login',
    )
  }
}

async function api(path, init) {
  const response = await call(`${APP}/api${path}`, init)
  if (!response.ok) throw new Problem(`the app answered ${response.status}`)
  return response.json()
}

let lastDownload = 0

async function download(url) {
  for (let i = 1; ; i++) {
    // Websites block programs that ask for many files at once.
    await sleep(Math.max(0, lastDownload + DOWNLOAD_PAUSE - Date.now()))
    let problem
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'demo-document-loader/1.0' }, // Zenodo refuses the default name, "node"
        signal: AbortSignal.timeout(10 * 60_000),
      })
      if (response.ok) return Buffer.from(await response.arrayBuffer())
      problem = `the website answered ${response.status}`
      if (response.status < 500 && response.status !== 429) i = 3 // asking again does not help
    } catch (error) {
      problem = error.cause?.message || error.message
    } finally {
      lastDownload = Date.now()
    }
    if (i === 3) throw new Problem(`it could not be downloaded: ${problem}. Open ${url} in a browser to see why`)
  }
}

const checksum = (data) => createHash('sha256').update(data).digest('hex')

/** The file from an earlier run, or else from the internet. Only a file with the right checksum is kept. */
async function getFile({ name, url, sha256: listed, sourcePage }) {
  const sha256 = listed.toLowerCase() // PowerShell writes it in capitals
  const path = `${FILES}/${sha256}`
  const saved = await readFile(path).catch(() => null)
  if (saved && checksum(saved) === sha256) return saved

  console.log(`Downloading "${name}"`)
  const data = await download(url)
  if (checksum(data) !== sha256) {
    throw new Problem(
      `the downloaded file is not the one in the list, so it was not uploaded. Its checksum is ${checksum(data)} and not ${sha256}. ` +
        `Look at ${sourcePage}. If the file there was changed on purpose, check it and write its new checksum in docker/demo/documents.json`,
    )
  }
  await writeFile(`${path}.part`, data)
  await rename(`${path}.part`, path)
  return data
}

async function upload(name, data) {
  const body = new FormData()
  body.append('files', new Blob([data]), name)
  const { accepted, rejected } = await api('/documents', { method: 'POST', body })
  if (rejected.length > 0) throw new Problem(REASONS[rejected[0].reason] ?? rejected[0].reason)
  return accepted[0].id
}

async function load() {
  if (process.env.LOGIN_ISSUER) {
    throw new Problem(
      'The demo documents need the login server that is included, and LOGIN_ISSUER in .env names another one. Upload the documents in the app instead.',
    )
  }
  const documents = JSON.parse(await readFile('/demo/documents.json', 'utf8'))
  await mkdir(FILES, { recursive: true })
  await forward(process.env.UI_PORT, 'login', 4180)
  await forward(process.env.LOGIN_PORT, 'login-server', 8080)
  await logIn()

  let failed = 0
  const fail = (name, error) => {
    failed++
    console.log(`FAILED  "${name}": ${error.message}`)
  }

  const waiting = new Map()
  for (const document of documents) {
    try {
      const id = await upload(document.name, await getFile(document))
      waiting.set(id, { name: document.name, start: Date.now() })
    } catch (error) {
      fail(document.name, error)
    }
  }

  if (waiting.size > 0) console.log('Waiting until the documents are ready. The first time, this can take several minutes.')
  for (const end = Date.now() + READY_WITHIN; waiting.size > 0; await sleep(2000)) {
    const library = new Map((await api('/documents')).map((document) => [document.id, document]))
    for (const [id, { name, start }] of waiting) {
      const document = library.get(id)
      if (document?.status === 'processing' && Date.now() < end) continue
      waiting.delete(id)
      if (document?.status === 'ready') console.log(`ready   "${name}" after ${Math.round((Date.now() - start) / 1000)} seconds`)
      else if (!document) fail(name, new Problem('it was deleted while it was loading'))
      else if (document.status === 'failed') fail(name, new Problem(REASONS[document.error] ?? document.error))
      else fail(name, new Problem('it is still not ready after an hour. It may finish later'))
    }
  }

  if (failed > 0) {
    throw new Problem(
      `${failed} of ${documents.length} demo documents could not be loaded. After fixing it, run docker compose --profile demo up -d again.`,
    )
  }
  console.log(`All ${documents.length} demo documents are ready.`)
}

try {
  await load()
  process.exit(0)
} catch (error) {
  console.log(error instanceof Problem ? error.message : `The demo documents could not be loaded: ${error.cause?.message || error.message}`)
  process.exit(1)
}

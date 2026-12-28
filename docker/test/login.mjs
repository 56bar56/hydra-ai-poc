// Logs in like a browser and checks that nothing is open without a login. It needs a running project:
//
//   docker compose -f docker-compose.yml -f docker/test/compose.yml up -d --build login
//   node --env-file=.env docker/test/login.mjs
//
// It also works with the real models, but then the first answer can take a minute.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const APP = `http://localhost:${process.env.UI_PORT || 8080}`
const LOGIN_SERVER = `http://localhost:${process.env.LOGIN_PORT || 8081}`
const PASSWORD = process.env.DEMO_PASSWORD
assert(PASSWORD, 'Set DEMO_PASSWORD, for example with node --env-file=.env')

/** A browser without a screen: it keeps cookies, and goes from page to page. */
class Browser {
  cookies = new Map()

  async fetch(address, { headers = {}, ...init } = {}) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    const response = await fetch(address, { redirect: 'manual', ...init, headers: { ...(cookie && { cookie }), ...headers } })
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)
      if (value === '' || /max-age=0|expires=\w+, 0?1[ -]jan[ -]1970/i.test(line)) this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    return response
  }

  async open(address, init) {
    let response = await this.fetch(address, init)
    for (let i = 0; response.status >= 300 && response.status < 400; i++) {
      assert(i < 10, `Too many redirects, the last one to ${new URL(response.headers.get('location'), address).pathname}`)
      address = new URL(response.headers.get('location'), address).href
      response = await this.fetch(address, { headers: init?.headers })
    }
    return { address, status: response.status, html: await response.text() }
  }

  async logIn(username, password = PASSWORD, headers = {}) {
    const page = await this.open(APP, { headers })
    assert(page.address.startsWith(LOGIN_SERVER), `Expected the login page, but got ${new URL(page.address).origin}`)
    const action = /<form[^>]*action="([^"]+)"/.exec(page.html)?.[1].replaceAll('&amp;', '&')
    assert(action, 'The login page has no form')
    return this.open(action, { method: 'POST', headers, body: new URLSearchParams({ username, password }) })
  }
}

const checks = []
const check = (name, run) => checks.push([name, run])

const CALLS = [
  ['GET', '/api/me'], ['GET', '/api/documents'], ['GET', '/api/documents/any/content'], ['GET', '/api/search?q=a'],
  ['GET', '/api/feedback'], ['GET', '/api/usage'], ['GET', '/api/models'], ['POST', '/api/chat'], ['POST', '/api/logout'],
]
async function expectClosed(browser, init) {
  for (const [method, path] of CALLS) {
    const response = await browser.fetch(APP + path, { method, ...init })
    assert.equal(response.status, 401, `${method} ${path}`)
  }
}

const dana = new Browser()

check('Without a login, every call is refused and every page leads to the login', async () => {
  const stranger = new Browser()
  await expectClosed(stranger)
  for (const path of ['/', '/documents', '/assets/any.js', '/logged-in']) {
    const response = await stranger.fetch(APP + path)
    assert.equal(response.status, 302, path)
    assert(response.headers.get('location').startsWith(LOGIN_SERVER), path)
  }
})

check('A made-up login or a header with a name does not help', async () => {
  const headers = { authorization: 'Bearer a.b.c', cookie: '_mazal=made-up', 'x-forwarded-user': 'dana', 'x-forwarded-email': 'dana@example.org' }
  await expectClosed(new Browser(), { headers })
})

check('The login page is in Hebrew and in English, in the right direction', async () => {
  const hebrew = await new Browser().open(APP, { headers: { 'accept-language': 'he' } })
  assert.match(hebrew.html, /<html[^>]*lang="he"[^>]*dir="rtl"/)
  assert.match(hebrew.html, /סיסמה/)
  const english = await new Browser().open(APP, { headers: { 'accept-language': 'en' } })
  assert.match(english.html, /<html[^>]*lang="en"[^>]*dir="ltr"/)
  assert.match(english.html, /Password/)
})

check('A wrong password stays outside', async () => {
  const browser = new Browser()
  const page = await browser.logIn('dana', 'wrong', { 'accept-language': 'he' })
  assert(page.address.startsWith(LOGIN_SERVER))
  assert.match(page.html, /לא נכונים/)
  await expectClosed(browser)
})

check('After logging in, the app knows the person', async () => {
  const page = await dana.logIn('dana')
  assert.equal(new URL(page.address).origin, APP)
  assert.match(page.html, /<title>MAZAL AI/)
  const me = await (await dana.fetch(`${APP}/api/me`, { headers: { 'x-forwarded-user': 'omer', authorization: 'Bearer a.b.c' } })).json()
  assert.equal(me.name, 'דנה לוי')
  assert.equal(me.canLogOut, true)

  const omer = new Browser()
  await omer.logIn('omer')
  const other = await (await omer.fetch(`${APP}/api/me`)).json()
  assert.equal(other.name, 'Omer Katz')
  assert.notEqual(other.id, me.id)
})

check('The person can add a document, and ask about it through the agent', async () => {
  const body = new FormData()
  body.append('files', new Blob(['Every employee gets 18 vacation days a year.']), 'login-test.md')
  const { accepted: [{ id }] } = await (await dana.fetch(`${APP}/api/documents`, { method: 'POST', body })).json()
  try {
    for (let i = 0; ; i++) {
      const { status } = (await (await dana.fetch(`${APP}/api/documents`)).json()).find((item) => item.id === id)
      if (status === 'ready') break
      assert(status === 'processing' && i < 120, `The document is ${status}`)
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    const answer = await dana.fetch(`${APP}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'How many vacation days?' }], documentIds: [id] }),
    })
    const events = await answer.text()
    assert.match(events, /event: citation/)
    assert.match(events, /event: done/)
  } finally {
    assert.equal((await dana.fetch(`${APP}/api/documents/${id}`, { method: 'DELETE' })).status, 204)
  }
})

check('A website cannot use the login', async () => {
  const response = await dana.fetch(`${APP}/api/logout`, { method: 'POST', headers: { origin: 'http://evil.example' } })
  assert.equal(response.status, 403)
})

check('After logging out, calls are refused and the login page asks for the password again', async () => {
  assert.equal((await dana.fetch(`${APP}/api/logout`, { method: 'POST' })).status, 204)
  const page = await dana.open(`${APP}/oauth2/sign_out?rd=%2F`)
  await expectClosed(dana)
  assert(page.address.startsWith(LOGIN_SERVER), 'The login server still knew the person')
  assert.match(page.html, /type="password"/)
})

check('No login token or secret is in the logs', async () => {
  const logs = execFileSync('docker', ['compose', 'logs', '--no-color'], { encoding: 'utf8', maxBuffer: 2 ** 28 })
  assert(logs.length > 0)
  // Tokens start with an encoded {" and have dots.
  assert.doesNotMatch(logs, /eyJ[\w-]{10,}\.[\w-]+/, 'A token is in the logs')
  assert.doesNotMatch(logs, /[?&]code=/, 'A one-time login code is in the logs')
  for (const name of ['DEMO_PASSWORD', 'LOGIN_CLIENT_SECRET', 'LOGIN_COOKIE_SECRET']) {
    assert(!process.env[name] || !logs.includes(process.env[name]), `${name} is in the logs`)
  }
})

let failed = 0
for (const [name, run] of checks) {
  try {
    await run()
    console.log(`ok      ${name}`)
  } catch (error) {
    failed++
    console.log(`FAILED  ${name}\n        ${error.message.split('\n').slice(0, 6).join('\n        ')}`)
  }
}
process.exitCode = failed ? 1 : 0

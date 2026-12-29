// Logs in to the running app like a person in the browser, for the scripts that run on the computer itself.
import assert from 'node:assert/strict'

export const APP = `http://localhost:${process.env.UI_PORT || 8080}`
export const LOGIN_SERVER = `http://localhost:${process.env.LOGIN_PORT || 8081}`

/** A browser without a screen: it keeps cookies, and goes from page to page. */
export class Browser {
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

  async logIn(username, password = process.env.DEMO_PASSWORD, headers = {}) {
    const page = await this.open(APP, { headers })
    assert(page.address.startsWith(LOGIN_SERVER), `Expected the login page, but got ${new URL(page.address).origin}`)
    const action = /<form[^>]*action="([^"]+)"/.exec(page.html)?.[1].replaceAll('&amp;', '&')
    assert(action, 'The login page has no form')
    return this.open(action, { method: 'POST', headers, body: new URLSearchParams({ username, password }) })
  }
}

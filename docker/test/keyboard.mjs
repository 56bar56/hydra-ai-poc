// Uses the login with the keyboard only, in a real Chrome without a window. It needs the same running
// project as login.mjs:
//
//   node --env-file=.env docker/test/keyboard.mjs
//
// Set CHROME to the path of Chrome or Edge if it is not found.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const APP = `http://localhost:${process.env.UI_PORT || 8080}`
const LOGIN_SERVER = `http://localhost:${process.env.LOGIN_PORT || 8081}`
const PASSWORD = process.env.DEMO_PASSWORD
assert(PASSWORD, 'Set DEMO_PASSWORD, for example with node --env-file=.env')

const CHROME = [
  process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((path) => path && existsSync(path))
assert(CHROME, 'Chrome was not found. Set CHROME to its path')

const profile = mkdtempSync(join(tmpdir(), 'mazal-keyboard-'))
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'])
const browserUrl = await new Promise((resolve, reject) => {
  let text = ''
  chrome.stderr.on('data', (data) => {
    text += data
    const url = /DevTools listening on (ws:\S+)/.exec(text)?.[1]
    if (url) resolve(url)
  })
  chrome.on('exit', () => reject(new Error(`Chrome did not start: ${text.slice(-500)}`)))
})
const targets = `http://${new URL(browserUrl).host}/json`

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const page = (await (await fetch(targets)).json()).find(({ type }) => type === 'page')
const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve) => (socket.onopen = resolve))
const waiting = new Map()
let lastId = 0
socket.onmessage = ({ data }) => {
  const { id, result, error } = JSON.parse(data)
  waiting.get(id)?.(error ? { error } : result)
  waiting.delete(id)
}
const send = (method, params = {}) =>
  new Promise((resolve) => {
    waiting.set(++lastId, resolve)
    socket.send(JSON.stringify({ id: lastId, method, params }))
  })

/** Undefined while a page is loading. */
const read = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value

async function until(what, expression, seconds = 20) {
  for (let i = 0; i < seconds * 10; i++) {
    if (await read(`Boolean(${expression})`)) return
    await sleep(100)
  }
  const state = await read(`location.origin + location.pathname + ' | ' + document.body.innerText.slice(0, 300)`)
  throw new Error(`Waited ${seconds} seconds for ${what}. The page is ${state}`)
}

const KEYS = { Tab: 9, Enter: 13, ArrowDown: 40, ArrowUp: 38, Escape: 27 }
async function press(key) {
  const event = { key, code: key, windowsVirtualKeyCode: KEYS[key], ...(key === 'Enter' && { text: '\r' }) }
  await send('Input.dispatchKeyEvent', { type: event.text ? 'keyDown' : 'rawKeyDown', ...event })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
}
const type = (text) => send('Input.insertText', { text })
const hasFocus = (selector) => read(`document.activeElement?.matches(${JSON.stringify(selector)})`)

/** Presses Tab until the element has the focus. */
async function tabTo(name, selector) {
  for (let i = 0; i < 60; i++) {
    if (await hasFocus(selector)) return
    await press('Tab')
  }
  throw new Error(`Tab does not reach ${name}`)
}

async function logIn(username) {
  await until('the login page', `location.origin === '${LOGIN_SERVER}' && document.querySelector('#username')`)
  await tabTo('the user name', '#username')
  await type(username)
  await tabTo('the password', '#password')
  await type(PASSWORD)
  await press('Enter')
}
const appOf = (name) => `location.origin === '${APP}' && document.querySelector('.person')?.innerText.includes('${name}')`
const DIALOG = `document.querySelector('dialog[open] .button-primary')`

const checks = [
  ['The language can be changed', async () => {
    await send('Page.navigate', { url: APP })
    await until('the Hebrew login page', `document.documentElement.lang === 'he' && document.querySelector('#username')`)
    await tabTo('the list of languages', 'select')
    const [current, other] = await read(`[document.activeElement.selectedIndex, [...document.activeElement.options].findIndex((o) => /english/i.test(o.text))]`)
    assert(other >= 0, 'English is not in the list')
    for (let i = 0; i < Math.abs(other - current); i++) await press(other > current ? 'ArrowDown' : 'ArrowUp')
    await press('Enter')
    await until('the English login page', `document.documentElement.lang === 'en' && document.documentElement.dir === 'ltr'`)
  }],
  ['Someone can log in', async () => {
    await logIn('dana')
    await until('the app', appOf('דנה לוי'))
  }],
  ['When the login has ended, someone can log in again and keeps the page', async () => {
    await read(`window.stayed = true`)
    const { cookies } = await send('Network.getCookies', { urls: [APP] })
    const ours = cookies.filter(({ name }) => name.startsWith('_mazal'))
    assert(ours.length > 0)
    for (const { name, domain, path } of ours) await send('Network.deleteCookies', { name, domain, path })
    await until('the question to log in again', DIALOG)
    await press('Escape')
    assert(await read(`Boolean(${DIALOG})`), 'Escape closed the question')
    await tabTo('the button to log in', 'dialog .button-primary')
    await press('Enter') // opens a tab, where the login server still knows the person
    await until('the app to carry on', `!${DIALOG} && ${appOf('דנה לוי')}`)
    assert.equal(await read(`window.stayed`), true, 'The page was loaded again')
  }],
  ['Someone can log out', async () => {
    await tabTo('the button to log out', '.person button')
    await press('Enter')
    await until('the login page', `location.origin === '${LOGIN_SERVER}' && document.querySelector('#password')`)
  }],
]

let failed = 0
try {
  await send('Page.enable')
  await send('Network.enable')
  // Wide enough to show the sidebar, with the person in it.
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  await send('Network.setExtraHTTPHeaders', { headers: { 'accept-language': 'he' } })
  for (const [name, run] of checks) {
    try {
      await run()
      console.log(`ok      ${name}`)
    } catch (error) {
      console.log(`FAILED  ${name}\n        ${error.message}`)
      console.log(`::error::${name}: ${error.message.replaceAll('\n', ' ').slice(0, 600)}`) // shown by GitHub
      failed++
      break // the next checks start where this one ends
    }
  }
} finally {
  socket.close()
  const ended = new Promise((resolve) => chrome.once('exit', resolve))
  chrome.kill()
  await ended
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
}
process.exitCode = failed ? 1 : 0

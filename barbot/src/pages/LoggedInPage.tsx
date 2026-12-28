import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { browser } from '../browser'
import { usePreferences } from '../preferences'

/** Where the tab for logging in again ends. The first tab notices the login by itself. */
export function LoggedInPage() {
  const { t } = usePreferences()

  useEffect(() => {
    browser.close() // browsers allow this only for tabs that a page opened
  }, [])

  return (
    <main className="logged-in centered">
      <h1>{t('loggedIn')}</h1>
      <p>{t('loggedInHint')}</p>
      <Link className="button-secondary" to="/">{t('openApp')}</Link>
    </main>
  )
}

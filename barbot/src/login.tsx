import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, loginEvents } from './api/client'
import type { Me } from './api/types'
import { useApi } from './api/useApi'
import { browser } from './browser'
import { LoginEndedDialog } from './components/LoginEndedDialog'

// The login proxy in docker-compose.yml answers these, and not our own servers.
const START_LOGIN = '/oauth2/start?rd=%2Flogged-in'
const END_LOGIN = '/oauth2/sign_out?rd=%2F'
const ASK_AGAIN_MS = 3000

interface Login {
  /** null until it is loaded. */
  me: Me | null
  logOut: () => Promise<void>
}

const LoginContext = createContext<Login | null>(null)

const refreshMe = (me: Me | null) => (me ? 60_000 : 5000)

/** Knows who is logged in, and asks for a new login when it has ended. */
export function LoginProvider({ children }: { children: ReactNode }) {
  const { data: me, reload } = useApi(api.getMe, refreshMe)
  const [ended, setEnded] = useState(false)
  const firstId = useRef<string>(undefined)

  // Someone else logged in, here or in another tab. The chats on this page belong to the person before.
  useEffect(() => {
    if (!me) return
    firstId.current ??= me.id
    if (firstId.current !== me.id) browser.reload()
  }, [me])

  useEffect(() => {
    const onEnded = () => setEnded(true)
    loginEvents.addEventListener('ended', onEnded)
    return () => loginEvents.removeEventListener('ended', onEnded)
  }, [])

  // The login happens in another tab, so ask until it is there.
  useEffect(() => {
    if (!ended) return
    const timer = setInterval(async () => {
      try {
        const { id } = await api.getMe()
        if (firstId.current && firstId.current !== id) reload() // the page starts again, see above
        else setEnded(false)
      } catch {
        // Not logged in yet, or no connection.
      }
    }, ASK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [ended, reload])

  const logOut = useCallback(async () => {
    try {
      await api.logOut()
    } catch {
      // The login proxy must forget the login, whatever happened here.
    }
    browser.go(END_LOGIN)
  }, [])

  const value = useMemo(() => ({ me, logOut }), [me, logOut])
  return (
    <LoginContext value={value}>
      {children}
      {ended && <LoginEndedDialog onLogin={() => browser.open(START_LOGIN)} />}
    </LoginContext>
  )
}

export function useLogin(): Login {
  const login = useContext(LoginContext)
  if (!login) throw new Error('useLogin must be used inside LoginProvider')
  return login
}

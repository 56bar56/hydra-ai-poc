import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, loginEvents } from './api/client'
import type { Me } from './api/types'
import { useApi } from './api/useApi'
import { browser } from './browser'
import { LoginEndedDialog } from './components/LoginEndedDialog'
import { RefusedNote } from './components/RefusedNote'
import { allows, type Permission } from './roles'
import { forgetChats } from './savedChats'

// The login proxy in docker-compose.yml answers these, and not our own servers.
const START_LOGIN = '/oauth2/start?rd=%2Flogged-in'
const END_LOGIN = '/oauth2/sign_out?rd=%2F'
const ASK_AGAIN_MS = 3000

interface Login {
  /** null until it is loaded. */
  me: Me | null
  logOut: () => Promise<void>
  /** Whether to offer something. The server decides by itself. False until `me` is loaded. */
  can: (permission: Permission) => boolean
  /** Asks again who this is, after their own role changed. */
  refresh: () => void
}

const LoginContext = createContext<Login | null>(null)

/** Someone without a workspace waits to be added, so ask more often. */
const refreshMe = (me: Me | null) => (me && me.role !== null ? 60_000 : 5000)

/** Knows who is logged in, and asks for a new login when it has ended. */
export function LoginProvider({ children }: { children: ReactNode }) {
  const { data: me, reload } = useApi(api.getMe, refreshMe)
  const [ended, setEnded] = useState(false)
  const [refused, setRefused] = useState(false)
  const firstId = useRef<string>(undefined)

  // Someone else logged in, here or in another tab. The chats on this page belong to the person before.
  useEffect(() => {
    if (!me) return
    firstId.current ??= me.id
    if (firstId.current !== me.id) browser.reload()
    // The chats quote documents that this person may no longer read.
    else if (me.role === null) forgetChats(me.id)
  }, [me])

  useEffect(() => {
    const onEnded = () => setEnded(true)
    // The role probably changed after the page was loaded. Buttons that are no longer allowed then disappear.
    const onForbidden = (event: Event) => {
      if ((event as CustomEvent<boolean>).detail) setRefused(true)
      reload()
    }
    loginEvents.addEventListener('ended', onEnded)
    loginEvents.addEventListener('forbidden', onForbidden)
    return () => {
      loginEvents.removeEventListener('ended', onEnded)
      loginEvents.removeEventListener('forbidden', onForbidden)
    }
  }, [reload])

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
    if (firstId.current) forgetChats(firstId.current) // the next person may use this computer
    browser.go(END_LOGIN)
  }, [])

  const can = useCallback((permission: Permission) => me !== null && allows(me.role, permission), [me])
  const value = useMemo(() => ({ me, logOut, can, refresh: reload }), [me, logOut, can, reload])
  return (
    <LoginContext value={value}>
      {children}
      {refused && me?.role && <RefusedNote onClose={() => setRefused(false)} />}
      {ended && <LoginEndedDialog onLogin={() => browser.open(START_LOGIN)} />}
    </LoginContext>
  )
}

export function useLogin(): Login {
  const login = useContext(LoginContext)
  if (!login) throw new Error('useLogin must be used inside LoginProvider')
  return login
}

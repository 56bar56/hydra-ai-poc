import { LogOut } from 'lucide-react'
import { useState } from 'react'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'

/** Who is logged in, and the way out. Nothing on a developer's computer, where there is no login. */
export function PersonRow() {
  const { t } = usePreferences()
  const { me, logOut } = useLogin()
  const [leaving, setLeaving] = useState(false)
  if (!me?.canLogOut) return null

  return (
    <div className="person">
      <span className="person-name" title={me.email ?? undefined}>
        <bdi>{me.name}</bdi>
        {me.email && me.email !== me.name && <small dir="ltr">{me.email}</small>}
      </span>
      <button
        className="icon-button"
        disabled={leaving}
        onClick={() => {
          setLeaving(true)
          void logOut()
        }}
        aria-label={t('logOut')}
        title={t('logOut')}
      >
        <LogOut className="flip-rtl" size={17} />
      </button>
    </div>
  )
}

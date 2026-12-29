import { LogOut } from 'lucide-react'
import { useState } from 'react'
import { useChats } from '../chats'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'
import { DeleteDialog } from './DeleteDialog'

/** Who is logged in, and the way out. Nothing on a developer's computer, where there is no login. */
export function PersonRow() {
  const { t } = usePreferences()
  const { me, logOut } = useLogin()
  const { chats } = useChats()
  const [leaving, setLeaving] = useState(false)
  const [asking, setAsking] = useState(false)
  if (!me?.canLogOut) return null

  function leave() {
    setLeaving(true)
    return logOut()
  }

  return (
    <div className="person">
      <span className="person-name" title={me.email ?? undefined}>
        <bdi>{me.name}</bdi>
        {me.email && me.email !== me.name && <small dir="ltr">{me.email}</small>}
      </span>
      <button
        className="icon-button"
        disabled={leaving}
        onClick={() => (chats.length ? setAsking(true) : void leave())}
        aria-label={t('logOut')}
        title={t('logOut')}
      >
        <LogOut className="flip-rtl" size={17} />
      </button>
      {asking && (
        <DeleteDialog
          title={t('logOutTitle')}
          name={me.name}
          explanation={t('logOutExplanation')}
          confirmLabel={t('logOut')}
          onConfirm={leave}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  )
}

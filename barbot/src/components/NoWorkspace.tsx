import { useLogin } from '../login'
import { usePreferences } from '../preferences'

/** For someone who logged in but was not added to a workspace, or was removed from it. */
export function NoWorkspace() {
  const { t } = usePreferences()
  const { me, logOut } = useLogin()
  return (
    <main className="logged-in centered">
      <h1>{t('noWorkspace')}</h1>
      {me?.email ? (
        <>
          <p>{t('noWorkspaceHint')}</p>
          <p><bdi className="workspace-email" dir="ltr">{me.email}</bdi></p>
          <p>{t('noWorkspaceNext')}</p>
        </>
      ) : (
        <p>{t('noWorkspaceNoEmail')}</p>
      )}
      {me?.canLogOut && <button className="button-secondary" onClick={() => void logOut()}>{t('logOut')}</button>}
    </main>
  )
}

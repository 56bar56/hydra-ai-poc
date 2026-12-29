import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { MAX_EMAIL, type NewMember, type Role } from '../api/types'
import { usePreferences } from '../preferences'
import type { TranslationKey } from '../translations'

interface Props {
  /** The roles that this person may give. */
  roles: readonly Role[]
  onAdd: (member: NewMember) => Promise<void>
  onClose: () => void
}

const errors: Record<number, TranslationKey> = { 400: 'invalidEmail', 403: 'notAllowed', 409: 'memberExists' }

export function AddMemberDialog({ roles, onAdd, onClose }: Props) {
  const { t } = usePreferences()
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('member')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<TranslationKey | null>(null)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onAdd({ email: email.trim(), role })
      onClose()
    } catch (failure) {
      setError((failure instanceof ApiError && errors[failure.status]) || 'actionFailed')
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={`${id}-title`} onClose={onClose}>
      <form onSubmit={(event) => void save(event)}>
        <h2 id={`${id}-title`}>{t('addMember')}</h2>
        <p>{t('addMemberHint')}</p>
        <label className="field">
          {t('memberEmail')}
          <input type="email" dir="ltr" autoFocus maxLength={MAX_EMAIL} value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="field">
          {t('role')}
          <select value={role} onChange={(event) => setRole(event.target.value as Role)}>
            {roles.map((value) => (
              <option key={value} value={value}>{t(`role_${value}`)}</option>
            ))}
          </select>
          <small>{t(`roleHint_${role}`)}</small>
        </label>
        {error && <p className="alert" role="alert">{t(error)}</p>}
        <div className="dialog-actions">
          <button type="button" className="button-secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="button-primary" disabled={busy || !email.trim()}>{t('add')}</button>
        </div>
      </form>
    </dialog>
  )
}

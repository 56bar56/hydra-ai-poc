import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { api, ModelError } from '../api/client'
import type { ModelList } from '../api/types'
import { usePreferences } from '../preferences'
import type { TranslationKey } from '../translations'

interface Props {
  models: ModelList
  onChange: (models: ModelList) => void
  onClose: () => void
}

export function ModelDialog({ models, onChange, onClose }: Props) {
  const { t } = usePreferences()
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [chosen, setChosen] = useState(models.current)
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<TranslationKey | null>(null)
  const isOnline = models.online.includes(chosen)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  function choose(label: string) {
    setChosen(label)
    setApiKey('') // a key must never go to another provider
    setError(null)
  }

  async function connect(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onChange(await api.changeModel(chosen, isOnline ? apiKey.trim() : undefined))
      onClose()
    } catch (failure) {
      setError(errorText(failure, isOnline))
      setBusy(false)
    }
  }

  const group = (title: TranslationKey, hint: TranslationKey, labels: string[]) =>
    labels.length > 0 && (
      <fieldset className="model-group" disabled={busy}>
        <legend>{t(title)}</legend>
        <small>{t(hint)}</small>
        {labels.map((label) => (
          <label key={label} className="model-option">
            <input type="radio" name={id} checked={chosen === label} onChange={() => choose(label)} />
            <bdi>{label}</bdi>
          </label>
        ))}
      </fieldset>
    )

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={`${id}-title`} onClose={onClose}>
      <form onSubmit={(event) => void connect(event)}>
        <h2 id={`${id}-title`}>{t('changeModel')}</h2>
        {group('localModels', 'localModelsHint', models.local)}
        {group('onlineModels', 'onlineModelsHint', models.online)}
        {isOnline && (
          <div className="model-key">
            <p className="notice">{t('onlineWarning', { name: chosen })}</p>
            <label htmlFor={`${id}-key`}>{t('apiKey', { name: chosen })}</label>
            <input
              id={`${id}-key`}
              type="password"
              dir="ltr"
              autoComplete="off"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              disabled={busy}
            />
            <small>{t('apiKeyHint')}</small>
          </div>
        )}
        <div className="model-footer">
          {error && <p className="alert" role="alert">{t(error)}</p>}
          <div className="dialog-actions">
            <button type="button" className="button-secondary" onClick={onClose}>{t('cancel')}</button>
            <button className="button-primary" disabled={busy || (isOnline ? !apiKey.trim() : chosen === models.current)}>
              {t(busy ? 'connecting' : 'connect')}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  )
}

function errorText(failure: unknown, isOnline: boolean): TranslationKey {
  if (!(failure instanceof ModelError)) return 'actionFailed'
  if (failure.code === 'unreachable') return isOnline ? 'modelError_unreachable_online' : 'modelError_unreachable_local'
  return `modelError_${failure.code}`
}

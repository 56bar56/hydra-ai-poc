import { Cloud, Cpu } from 'lucide-react'
import { useState } from 'react'
import { useChats } from '../chats'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'
import { ModelDialog } from './ModelDialog'

/** Shows which model answers. The cloud means that it is online. */
export function ModelButton() {
  const { t } = usePreferences()
  const { models, setModels } = useChats()
  const { can } = useLogin()
  const [open, setOpen] = useState(false)
  if (!models) return null

  const content = (
    <>
      {models.online.includes(models.current) ? <Cloud size={15} /> : <Cpu size={15} />}
      <bdi>{models.current}</bdi>
    </>
  )
  if (!can('manage')) {
    const label = t('modelInUse', { name: models.current })
    return <span className="model-button fixed" role="img" aria-label={label} title={label}>{content}</span>
  }

  const label = t('currentModel', { name: models.current })
  return (
    <>
      <button className="model-button" onClick={() => setOpen(true)} aria-label={label} title={label}>
        {content}
      </button>
      {open && <ModelDialog models={models} onChange={setModels} onClose={() => setOpen(false)} />}
    </>
  )
}

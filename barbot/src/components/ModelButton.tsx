import { Cloud, Cpu } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { usePreferences } from '../preferences'
import { ModelDialog } from './ModelDialog'

/** Shows which model answers. The cloud means that it is online. */
export function ModelButton() {
  const { t } = usePreferences()
  const { data: models, update } = useApi(api.listModels)
  const [open, setOpen] = useState(false)
  if (!models) return null

  const label = t('currentModel', { name: models.current })
  return (
    <>
      <button className="model-button" onClick={() => setOpen(true)} aria-label={label} title={label}>
        {models.online.includes(models.current) ? <Cloud size={15} /> : <Cpu size={15} />}
        <bdi>{models.current}</bdi>
      </button>
      {open && <ModelDialog models={models} onChange={(next) => update(() => next)} onClose={() => setOpen(false)} />}
    </>
  )
}

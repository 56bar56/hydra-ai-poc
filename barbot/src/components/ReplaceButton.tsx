import { FileUp } from 'lucide-react'
import { useRef } from 'react'
import { DOCUMENT_TYPES, type KnowledgeDocument } from '../api/types'
import { canReplace, isBusy, useDocuments } from '../documents'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'

interface Props {
  document: KnowledgeDocument
  withLabel?: boolean
}

/** Chooses a file as the new version of a document. The upload list then asks the user to confirm. */
export function ReplaceButton({ document, withLabel }: Props) {
  const { t } = usePreferences()
  const { replace } = useDocuments()
  const { can } = useLogin()
  const input = useRef<HTMLInputElement>(null)
  if (!can('documents') || !canReplace(document) || isBusy(document) || document.replacement?.status === 'processing') return null

  const label = t('replaceFile', { name: document.name })
  return (
    <>
      <button
        className={withLabel ? 'small-button' : 'icon-button'}
        onClick={() => input.current?.click()}
        aria-label={label}
        title={t('replaceWithNew')}
      >
        <FileUp size={withLabel ? 15 : 16} />
        {withLabel && t('replaceWithNew')}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        aria-label={label}
        accept={DOCUMENT_TYPES.map((extension) => `.${extension}`).join(',')}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) replace(document, file)
          event.target.value = ''
        }}
      />
    </>
  )
}

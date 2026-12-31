import { X } from 'lucide-react'
import { documentTypeOf } from '../api/types'
import { useDocuments, type Upload } from '../documents'
import { usePreferences } from '../preferences'
import { TypeBadge } from './TypeBadge'

/** Files that are uploading, were refused, or need a decision from the user. */
export function UploadList({ uploads }: { uploads: Upload[] }) {
  const { t } = usePreferences()
  if (uploads.length === 0) return null
  return (
    <ul className="uploads" aria-label={t('uploads')}>
      {uploads.map((item) => (
        <UploadRow key={item.key} item={item} />
      ))}
    </ul>
  )
}

function UploadRow({ item }: { item: Upload }) {
  const { t } = usePreferences()
  const { retryUpload, dismissUpload, answer } = useDocuments()
  const { key, file, progress, error, question, replaces } = item
  const type = documentTypeOf(file.name)

  return (
    <li>
      {type && <TypeBadge type={type} />}
      <bdi className="file-name">{file.name}</bdi>
      {error ? (
        <>
          <span className="error-text" role="alert">{t(`error_${error}`)}</span>
          {(error === 'upload_failed' || error === 'not_in_collection') && (
            <button className="text-button" onClick={() => retryUpload(key)}>{t('retry')}</button>
          )}
        </>
      ) : question ? (
        <>
          <span className="upload-question" role="status">
            {t(question === 'same_name' ? 'sameNameQuestion' : 'replaceQuestion', { name: replaces?.name ?? '' })}
          </span>
          <button className="button-secondary" onClick={() => answer(key, 'replace')}>{t('replace')}</button>
          {question === 'same_name' && (
            <button className="button-secondary" onClick={() => answer(key, 'keep_both')}>{t('keepBoth')}</button>
          )}
        </>
      ) : (
        <>
          <progress value={progress} max={1} aria-label={file.name} />
          <span className="mono upload-percent">{`${Math.round(progress * 100)}%`}</span>
        </>
      )}
      {(error || question) && (
        <button
          className="icon-button"
          onClick={() => dismissUpload(key)}
          aria-label={t('dismissFile', { name: file.name })}
          title={t(question ? 'cancel' : 'dismiss')}
        >
          <X size={16} />
        </button>
      )}
    </li>
  )
}

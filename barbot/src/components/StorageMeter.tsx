import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { formatBytes } from '../format'
import { usePreferences } from '../preferences'
import { Meter } from './Meter'

/** Keeps "10 GB" in reading order inside Hebrew text. */
const isolate = (text: string) => `\u2066${text}\u2069`

export function StorageMeter() {
  const { t } = usePreferences()
  const { data, failed } = useApi(api.getStorage)

  return (
    <div className="storage">
      <span>{t('storage')}</span>
      {failed ? (
        <span>{t('unavailable')}</span>
      ) : data ? (
        <>
          <Meter label={t('storage')} value={data.usedBytes} max={data.totalBytes} />
          <span className="storage-detail">
            {t('storageFree', {
              free: isolate(formatBytes(Math.max(0, data.totalBytes - data.usedBytes))),
              total: isolate(formatBytes(data.totalBytes)),
            })}
          </span>
        </>
      ) : (
        <span>…</span>
      )}
    </div>
  )
}

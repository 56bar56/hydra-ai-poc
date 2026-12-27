import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { formatTokens } from '../format'
import { usePreferences } from '../preferences'
import { Meter } from './Meter'

export function TokenMeter() {
  const { t } = usePreferences()
  const { data, failed } = useApi(api.getUsage)

  return (
    <div className="token-meter" title={t('tokenUsage')}>
      {failed ? (
        t('unavailable')
      ) : data ? (
        <>
          <span className="mono" dir="ltr">
            {formatTokens(data.usedTokens)}
            {data.limitTokens !== null && ` / ${formatTokens(data.limitTokens)}`}
          </span>
          {data.limitTokens !== null && (
            <Meter label={t('tokenUsage')} value={data.usedTokens} max={data.limitTokens} />
          )}
        </>
      ) : (
        '…'
      )}
    </div>
  )
}

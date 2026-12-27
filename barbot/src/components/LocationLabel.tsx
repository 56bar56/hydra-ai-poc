import type { SourceLocation } from '../api/types'
import { usePreferences } from '../preferences'

export function LocationLabel({ location }: { location: SourceLocation }) {
  const { t } = usePreferences()
  return (
    <>
      {t(`location_${location.kind}`)} <bdi>{location.value}</bdi>
    </>
  )
}

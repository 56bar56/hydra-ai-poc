import { useEffect, useState } from 'react'
import { usePreferences } from '../preferences'
import type { TranslationKey } from '../translations'
import { Constellation } from './Constellation'

const PHRASES: TranslationKey[] = [
  'searchingDocuments', 'working_stars', 'working_cooking', 'working_tfu', 'working_shuffling', 'working_wood',
]
const PHRASE_SECONDS = 3
const SHOW_TIME_AFTER_SECONDS = 5

/** Shown between the question and the first words of the answer. */
export function Working() {
  const { t } = usePreferences()
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000)
    return () => clearInterval(timer)
  }, [])

  const phrase = PHRASES[Math.floor(seconds / PHRASE_SECONDS) % PHRASES.length]
  return (
    // The chat already tells screen readers that an answer is being written.
    <div className="working is-working" aria-hidden="true">
      <Constellation />
      <span key={phrase} className="working-phrase">{t(phrase)}</span>
      {seconds >= SHOW_TIME_AFTER_SECONDS && <span className="working-time mono" dir="ltr">{seconds}s</span>}
    </div>
  )
}

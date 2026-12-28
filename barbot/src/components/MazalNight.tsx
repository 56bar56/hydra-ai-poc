import { useCallback, useEffect, useRef, useState } from 'react'
import { NIGHT_READY_MS, startNight } from '../mazalNight'
import { usePreferences } from '../preferences'
import type { TranslationKey } from '../translations'

const ROLL_MS = 1300
const RECORD_KEY = 'mazal.record'

const VERDICTS: [from: number, key: TranslationKey][] = [
  [95, 'luck_huge'], [75, 'luck_good'], [50, 'luck_fair'], [25, 'luck_weak'], [0, 'luck_bad'],
]

interface Props {
  /** Where the logo is. The night opens from there. */
  origin: { x: number; y: number }
  onClose: () => void
}

/** The surprise behind the logo: a night sky that measures today's luck. Only for fun. */
export function MazalNight({ origin, onClose }: Props) {
  const { t } = usePreferences()
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const night = useRef<ReturnType<typeof startNight>>(null)
  const roll = useRef(0)
  const [luck, setLuck] = useState<number | null>(null)
  const [settled, setSettled] = useState(false)
  const [record, setRecord] = useState(() => Number(localStorage.getItem(RECORD_KEY)) || 0)
  const [{ x, y }] = useState(origin)

  const spin = useCallback(() => {
    const result = Math.floor(Math.random() * 101)
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const started = performance.now()
    setSettled(false)
    cancelAnimationFrame(roll.current)
    const tick = (now: number) => {
      const part = calm ? 1 : Math.min((now - started) / ROLL_MS, 1)
      if (part < 1) {
        // Jumps around, and slows down towards the result.
        setLuck(Math.round(result * part + Math.random() * 100 * (1 - part)))
        roll.current = requestAnimationFrame(tick)
        return
      }
      setLuck(result)
      setSettled(true)
      setRecord((previous) => {
        const best = Math.max(previous, result)
        localStorage.setItem(RECORD_KEY, String(best))
        return best
      })
      night.current?.burst(result)
    }
    roll.current = requestAnimationFrame(tick)
  }, [])

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const scene = startNight(canvas.current!, { x, y }, calm)
    night.current = scene
    const timer = setTimeout(spin, calm ? 0 : NIGHT_READY_MS)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(roll.current)
      scene.stop()
    }
  }, [spin, x, y])

  const verdict = VERDICTS.find(([from]) => (luck ?? 0) >= from)![1]
  return (
    <dialog
      ref={dialog}
      className="mazal-night"
      aria-label={t('luckTitle')}
      style={{ '--origin': `${x}px ${y}px` } as React.CSSProperties}
      onClose={onClose}
    >
      <canvas ref={canvas} aria-hidden="true" />
      {luck !== null && (
        <div className="luck">
          <p>{t('luckTitle')}</p>
          <strong className={settled ? 'luck-number is-settled' : 'luck-number'} dir="ltr" aria-hidden={!settled}>{luck}%</strong>
          <p className="luck-verdict" role="status">{settled && t(verdict)}</p>
          <div className="luck-actions">
            <button className="button-primary" onClick={spin} disabled={!settled}>{t('spinAgain')}</button>
            <button className="button-secondary" onClick={onClose}>{t('backToWork')}</button>
          </div>
          <small>{t('luckRecord', { record: String(record) })}</small>
        </div>
      )}
    </dialog>
  )
}

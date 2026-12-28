import { useRef, useState } from 'react'
import { Logo } from './Logo'
import { MazalNight } from './MazalNight'

const DOUBLE_CLICK_MS = 500

/** The logo and name. Two quick clicks, or Enter twice, open a surprise. */
export function Brand() {
  const button = useRef<HTMLButtonElement>(null)
  const lastClick = useRef(-Infinity)
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null)

  function onClick() {
    const now = performance.now()
    if (now - lastClick.current > DOUBLE_CLICK_MS) {
      lastClick.current = now
      return
    }
    lastClick.current = -Infinity
    const { left, top, width, height } = button.current!.querySelector('.logo')!.getBoundingClientRect()
    setOrigin({ x: left + width / 2, y: top + height / 2 })
  }

  return (
    <>
      <button ref={button} type="button" className="brand" dir="ltr" onClick={onClick}>
        <Logo />
        MAZAL AI
      </button>
      {origin && <MazalNight origin={origin} onClose={() => setOrigin(null)} />}
    </>
  )
}

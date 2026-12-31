import type { PointerEvent } from 'react'
import { usePreferences } from '../preferences'
import { Constellation } from './Constellation'
import { Sky } from './Sky'

function greeting(hour: number) {
  if (hour >= 5 && hour < 12) return 'greeting_morning'
  if (hour >= 12 && hour < 18) return 'greeting_noon'
  return hour >= 18 && hour < 23 ? 'greeting_evening' : 'greeting_night'
}

/** The night sky of a new chat. It moves a little with the pointer. */
export function Hero() {
  const { t } = usePreferences()

  function onPointerMove({ currentTarget, clientX, clientY }: PointerEvent<HTMLDivElement>) {
    const { left, top, width, height } = currentTarget.getBoundingClientRect()
    currentTarget.style.setProperty('--pointer-x', String((clientX - left) / width - 0.5))
    currentTarget.style.setProperty('--pointer-y', String((clientY - top) / height - 0.5))
  }

  return (
    <div className="hero" onPointerMove={onPointerMove}>
      <Sky />
      <div className="hero-mark"><Constellation /></div>
      <p className="hero-greeting">{t(greeting(new Date().getHours()))}</p>
      <h2>{t('chatTitle')}</h2>
      <p>{t('chatSubtitle')}</p>
    </div>
  )
}

import { LUCKY_STAR, MAZAL_STARS, starPath } from '../constellation'

/** The M of MAZAL. The class around it decides if and how it moves. */
export function Constellation() {
  return (
    <svg className="constellation" viewBox="0 0 48 48" aria-hidden="true">
      <polyline pathLength={100} points={MAZAL_STARS.map(({ x, y }) => `${x},${y}`).join(' ')} />
      {MAZAL_STARS.map(({ x, y, r }, index) => (
        <path
          key={x}
          className={index === LUCKY_STAR ? 'star star-lucky' : 'star'}
          style={{ transformOrigin: `${x}px ${y}px`, animationDelay: `${index * 0.16}s` }}
          d={starPath(x, y, r)}
        />
      ))}
    </svg>
  )
}

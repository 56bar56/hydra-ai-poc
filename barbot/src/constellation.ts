/** "Mazal" first meant a constellation. This one is an M: five stars in a 48 by 48 square. */
export const MAZAL_STARS = [
  { x: 7, y: 38, r: 4.2 },
  { x: 12.5, y: 12, r: 5 },
  { x: 24, y: 28, r: 4.2 },
  { x: 35.5, y: 9, r: 7.5 }, // the lucky one
  { x: 41, y: 38, r: 4.2 },
] as const

export const LUCKY_STAR = 3

/** A star with four points, as an SVG path. */
export function starPath(x: number, y: number, r: number): string {
  const inner = r * 0.28
  const points = Array.from({ length: 8 }, (_, i) => {
    const angle = (i * Math.PI) / 4 - Math.PI / 2
    const radius = i % 2 ? inner : r
    return `${(x + Math.cos(angle) * radius).toFixed(2)} ${(y + Math.sin(angle) * radius).toFixed(2)}`
  })
  return `M${points.join('L')}Z`
}

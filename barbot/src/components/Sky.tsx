// The same "random" sky every time, so it does not jump when the page is drawn again.
const stars = (() => {
  let seed = 18 // chai, of course
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  return Array.from({ length: 70 }, () => ({ x: next() * 100, y: next() * 100, r: 0.5 + next() ** 3 * 1.6, delay: next() * 5 }))
})()

/** Small stars that twinkle behind other content. */
export function Sky() {
  return (
    <svg className="sky" aria-hidden="true">
      {stars.map(({ x, y, r, delay }, index) => (
        <circle key={index} cx={`${x}%`} cy={`${y}%`} r={r} style={{ animationDelay: `-${delay}s` }} />
      ))}
    </svg>
  )
}

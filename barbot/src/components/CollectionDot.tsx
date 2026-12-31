/** The same collection always has the same colour, without storing one. */
function hueOf(id: string): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return (hash * 137) % 360
}

export function CollectionDot({ id }: { id: string }) {
  return <span className="collection-dot" style={{ background: `oklch(0.65 0.15 ${hueOf(id)})` }} aria-hidden="true" />
}

import { Constellation } from './Constellation'

/** While an answer is written, the stars light up one after the other. */
export function Logo({ working = false }: { working?: boolean }) {
  return (
    <span className={working ? 'logo is-working' : 'logo'} aria-hidden="true">
      <Constellation />
    </span>
  )
}

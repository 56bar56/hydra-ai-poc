export function Logo({ large = false }: { large?: boolean }) {
  return <span className={large ? 'logo logo-large' : 'logo'} aria-hidden="true" />
}

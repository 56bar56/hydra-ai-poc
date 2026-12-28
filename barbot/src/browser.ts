/** Leaving the page, in one place so that tests can watch it. */
export const browser = {
  go: (address: string) => window.location.assign(address),
  open: (address: string) => window.open(address, '_blank'),
  reload: () => window.location.reload(),
  close: () => window.close(),
}

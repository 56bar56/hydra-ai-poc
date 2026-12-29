/* global document, matchMedia */
// Logging in often takes only a tenth of a second. This waits a moment before the form is sent, so that the stars
// of css/mazal.css can be seen. Without this file, logging in works the same, only without the wait.
const SHOW_MS = 900

document.addEventListener('submit', (event) => {
  const form = event.target
  if (form.id !== 'kc-form-login' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  event.preventDefault()
  // Keycloak has already switched the button off, so the form cannot be sent twice with it.
  if (form.dataset.sent) return // Enter was pressed again
  form.dataset.sent = 'yes'
  setTimeout(() => form.submit(), SHOW_MS) // submit() does not send this event again
})

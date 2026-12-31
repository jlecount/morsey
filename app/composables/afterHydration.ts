/**
 * Run `fn` as soon as the prerendered page has been taken over, or right away
 * if it already has. For anything the app must not go without, saved progress
 * above all: `onNuxtReady` also waits for the browser to be idle, and a busy
 * or background tab may never be.
 */
export function afterHydration(fn: () => void) {
  const nuxt = useNuxtApp()
  if (nuxt.isHydrating) nuxt.hooks.hookOnce('app:suspense:resolve', () => { fn() })
  else fn()
}

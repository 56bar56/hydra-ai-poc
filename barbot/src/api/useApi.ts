import { useEffect, useState } from 'react'

export interface ApiState<T> {
  data: T | null
  failed: boolean
}

/** Loads data on mount and refreshes it. `load` must be a stable function. */
export function useApi<T>(load: (signal: AbortSignal) => Promise<T>, refreshMs = 5000): ApiState<T> {
  const [state, setState] = useState<ApiState<T>>({ data: null, failed: false })

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>

    async function run() {
      try {
        const data = await load(controller.signal)
        if (!controller.signal.aborted) setState({ data, failed: false })
      } catch {
        if (!controller.signal.aborted) setState((previous) => ({ ...previous, failed: true }))
      }
      if (!controller.signal.aborted) timer = setTimeout(run, refreshMs)
    }

    void run()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [load, refreshMs])

  return state
}

import { useCallback, useEffect, useState } from 'react'

interface State<T> {
  data: T | null
  failed: boolean
}

export interface ApiState<T> extends State<T> {
  /** Drops any request in progress and loads again. */
  reload: () => void
  /** Changes the loaded data locally, before the server confirms it. */
  update: (change: (data: T) => T) => void
}

const everyFiveSeconds = () => 5000

/**
 * Loads data on mount, then again after the delay `refresh` returns (null stops).
 * `load` and `refresh` must be stable functions.
 */
export function useApi<T>(
  load: (signal: AbortSignal) => Promise<T>,
  refresh: (data: T | null) => number | null = everyFiveSeconds,
): ApiState<T> {
  const [state, setState] = useState<State<T>>({ data: null, failed: false })
  const [version, setVersion] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let latest: T | null = null

    async function run() {
      try {
        const data = await load(controller.signal)
        if (controller.signal.aborted) return
        latest = data
        setState({ data, failed: false })
      } catch {
        if (controller.signal.aborted) return
        setState((previous) => ({ ...previous, failed: true }))
      }
      const delay = refresh(latest)
      if (delay !== null) timer = setTimeout(run, delay)
    }

    void run()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [load, refresh, version])

  const reload = useCallback(() => setVersion((value) => value + 1), [])
  const update = useCallback((change: (data: T) => T) => {
    setState((previous) => (previous.data === null ? previous : { ...previous, data: change(previous.data) }))
  }, [])

  return { ...state, reload, update }
}

import { expect, it } from 'vitest'
import { readServerEvents } from './serverEvents'

it('joins events and Hebrew letters that are split between chunks', async () => {
  const bytes = new TextEncoder().encode(': ping\r\n\r\nevent: delta\r\ndata: {"text":"שלום"}\r\n\r\nevent: done\ndata: {}\n\n')
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const events = []
  for await (const event of readServerEvents(body, new AbortController().signal)) events.push(event)
  expect(events).toEqual([
    { event: 'delta', data: '{"text":"שלום"}' },
    { event: 'done', data: '{}' },
  ])
})

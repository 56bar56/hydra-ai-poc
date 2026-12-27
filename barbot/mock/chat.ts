import type { ChatEvent, SearchHit } from '../src/api/types.ts'

/** Words worth searching for, with a version that drops a one-letter Hebrew prefix such as ה or ב. */
function keywords(question: string): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}-]{4,}/gu) ?? []
  return words.flatMap((word) => (/^[והבלשכמ][א-ת]{4,}$/.test(word) ? [word, word.slice(1)] : [word]))
}

/** Splits text into small pieces, the way a model streams them. */
const deltas = (text: string): ChatEvent[] =>
  (text.match(/\S+\s*/g) ?? []).map((piece) => ({ type: 'delta', text: piece }))

/** Writes a canned answer from the sample passages. A question containing "fail" breaks midway. */
export function answerQuestion(question: string, search: (query: string) => SearchHit[]): ChatEvent[] {
  const hebrew = /[א-ת]/.test(question)
  if (/\bfail\b/i.test(question)) {
    return [...deltas(hebrew ? 'לפי המסמכים, ' : 'According to the documents, '), { type: 'error', code: 'model_unavailable' }]
  }

  const words = keywords(question)
  const hits = words.length ? search(words.join(' ')).slice(0, 2) : []
  if (hits.length === 0) {
    return [
      ...deltas(hebrew ? 'לא מצאתי את זה במסמכים.' : 'I could not find this in your documents.'),
      { type: 'done', found: false, inputTokens: 420, outputTokens: 12 },
    ]
  }

  const lines = hits.map((hit, index) => `- **${hit.documentName}**: ${hit.text} [${index + 1}]`)
  return [
    ...deltas(`${hebrew ? 'זה מה שמצאתי במסמכים:' : 'Here is what your documents say:'}\n\n${lines.join('\n')}`),
    ...hits.map(({ documentId, documentName, location, text }, index): ChatEvent => ({
      type: 'citation',
      number: index + 1,
      documentId,
      documentName,
      location,
      passage: text,
      quote: text.split(/(?<=\.)\s/)[0],
    })),
    { type: 'done', found: true, inputTokens: 1100, outputTokens: 140 },
  ]
}

export function streamEvents(events: ChatEvent[], delayMs: number, onSent: (event: ChatEvent) => void): Response {
  const encoder = new TextEncoder()
  let next = 0
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const event = events[next++]
      if (!event) return controller.close()
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      const { type, ...data } = event
      controller.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`))
      onSent(event)
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } })
}

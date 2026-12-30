import { createContext, useContext, useMemo, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Citation } from '../api/types'
import { textDirection } from '../format'
import { usePreferences } from '../preferences'
import { findSignedNumbers } from '../signedNumbers'

const CITATION = '#citation-'

interface Node {
  type: string
  value?: string
  url?: string
  label?: string | null
  children?: Node[]
  /** Which HTML element it becomes. */
  data?: { hName: string; hProperties: Record<string, string> }
}

const citationNode = (number: string): Node => ({
  type: 'link',
  url: CITATION + number,
  children: [{ type: 'text', value: number }],
})

/** Keeps signs with their number in Hebrew lines, as PassageText does for documents. */
function withNumbers(text: string): Node[] {
  const nodes: Node[] = []
  let done = 0
  for (const [start, end] of findSignedNumbers(text)) {
    const number = { type: 'text', value: text.slice(start, end) }
    nodes.push(
      { type: 'text', value: text.slice(done, start) },
      { type: 'signedNumber', data: { hName: 'bdi', hProperties: { dir: 'ltr' } }, children: [number] },
    )
    done = end
  }
  return [...nodes, { type: 'text', value: text.slice(done) }].filter(({ type, value }) => type !== 'text' || value)
}

/** Turns [1] in the text, but not inside code, into a link that AnswerText shows as a citation. */
function remarkCitations() {
  return function transform(node: Node) {
    node.children = node.children?.flatMap((child) => {
      if (child.type === 'linkReference' && /^\d+$/.test(child.label ?? '')) return citationNode(child.label!)
      if (child.type !== 'text') {
        transform(child)
        return child
      }
      return child.value!
        .split(/\[(\d+)\]/)
        .flatMap((part, index) => (index % 2 ? citationNode(part) : withNumbers(part)))
    })
  }
}

interface CitationState {
  citations: Citation[]
  activeNumber: number | null
  onCite: (number: number) => void
}

const CitationContext = createContext<CitationState>({ citations: [], activeNumber: null, onCite: () => {} })

function AnswerLink({ href, children }: { href?: string; children?: ReactNode }) {
  const { t } = usePreferences()
  const { citations, activeNumber, onCite } = useContext(CitationContext)

  // The model may repeat a link found in a document, so ordinary links stay plain text.
  if (!href?.startsWith(CITATION)) return <>{children}</>
  const number = Number(href.slice(CITATION.length))
  const citation = citations.find((item) => item.number === number)
  if (!citation) return <>[{number}]</>
  return (
    <button
      className="citation"
      aria-pressed={activeNumber === number}
      aria-label={t('openSource', { number: String(number), name: citation.documentName })}
      title={citation.documentName}
      onClick={() => onCite(number)}
    >
      {number}
    </button>
  )
}

// Defined once: new component functions on each render would recreate the buttons and lose focus.
const components: Components = {
  a: AnswerLink,
  pre: ({ children }) => <pre dir="ltr">{children}</pre>,
  table: ({ children }) => (
    <div className="table-scroll">
      <table>{children}</table>
    </div>
  ),
}

export function AnswerText({ text, citations, activeNumber, onCite }: CitationState & { text: string }) {
  const state = useMemo(() => ({ citations, activeNumber, onCite }), [citations, activeNumber, onCite])
  return (
    <CitationContext value={state}>
      <div className="answer-text" dir={textDirection(text)}>
        {/* Images are dropped: loading one could send document content to another server. */}
        <Markdown remarkPlugins={[remarkGfm, remarkCitations]} disallowedElements={['img']} components={components}>
          {text}
        </Markdown>
      </div>
    </CitationContext>
  )
}

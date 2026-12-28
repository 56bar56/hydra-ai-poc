import { ChevronDown, Files } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useCollections } from '../collections'
import { usePreferences } from '../preferences'
import { ALL_DOCUMENTS, isSameScope, useResolveScope, type ResolvedScope, type Scope } from '../scope'
import { CollectionDot } from './CollectionDot'
import { DocumentPicker } from './DocumentPicker'

interface Props {
  scope: ResolvedScope
  onChange: (scope: Scope) => void
}

/** Chooses what the next question searches: everything, one collection or some documents. */
export function ScopeMenu({ scope: current, onChange }: Props) {
  const { t } = usePreferences()
  const { collections } = useCollections()
  const resolve = useResolveScope()
  const [open, setOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const { scope } = current

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!area.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  function choose(next: Scope) {
    onChange(next)
    setOpen(false)
    button.current?.focus()
  }

  const option = (next: Scope) => {
    const { name, readyCount } = resolve(next)
    return (
      <button key={next.kind === 'collection' ? next.id : next.kind} aria-pressed={isSameScope(next, scope)} onClick={() => choose(next)}>
        {next.kind === 'collection' ? <CollectionDot id={next.id} /> : <Files size={15} />}
        <bdi>{name}</bdi>
        <span className="nav-count">{readyCount}</span>
      </button>
    )
  }

  return (
    <div ref={area}>
      <button
        ref={button}
        className="scope-button"
        aria-expanded={open}
        aria-label={t('chooseScope', { name: current.name })}
        onClick={() => setOpen(!open)}
      >
        {scope.kind === 'collection' && <CollectionDot id={scope.id} />}
        <bdi>{current.name}</bdi>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="scope-menu" role="group" aria-label={t('scopeTitle')}>
          {option(ALL_DOCUMENTS)}
          {collections?.map(({ id }) => option({ kind: 'collection', id }))}
          <hr />
          <button
            aria-pressed={scope.kind === 'documents'}
            onClick={() => {
              setOpen(false)
              setPicking(true)
            }}
          >
            {t('chooseDocuments')}
          </button>
        </div>
      )}
      {picking && (
        <DocumentPicker
          chosen={scope.kind === 'documents' ? scope.ids : []}
          onChoose={(ids) => choose({ kind: 'documents', ids })}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}

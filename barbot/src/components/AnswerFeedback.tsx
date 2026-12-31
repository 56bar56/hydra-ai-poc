import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { FEEDBACK_REASONS, MAX_FEEDBACK_COMMENT, type FeedbackReason, type Rating } from '../api/types'
import { usePreferences } from '../preferences'

interface Props {
  rating: Rating | null
  onRate: (rating: Rating | null) => Promise<void>
}

/** Thumbs up or down. A click saves at once, and "down" then offers to say why. */
export function AnswerFeedback({ rating, onRate }: Props) {
  const { t } = usePreferences()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<'feedbackThanks' | 'actionFailed' | null>(null)

  /** Returns whether it was saved. */
  async function save(next: Rating | null): Promise<boolean> {
    setBusy(true)
    setMessage(null)
    try {
      await onRate(next)
      return true
    } catch {
      setMessage('actionFailed')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function click(value: Rating['rating']) {
    const next = rating?.rating === value ? null : { rating: value, reason: null, comment: '' }
    if (!(await save(next))) return
    setAsking(next?.rating === 'down')
    if (next?.rating === 'up') setMessage('feedbackThanks')
  }

  async function explain(reason: FeedbackReason | null, comment: string) {
    if (!(await save({ rating: 'down', reason, comment }))) return
    setAsking(false)
    setMessage('feedbackThanks')
  }

  return (
    <>
      <button
        className="small-button"
        aria-pressed={rating?.rating === 'up'}
        aria-label={t('goodAnswer')}
        title={t('goodAnswer')}
        disabled={busy}
        onClick={() => void click('up')}
      >
        <ThumbsUp size={14} />
      </button>
      <button
        className="small-button"
        aria-pressed={rating?.rating === 'down'}
        aria-label={t('badAnswer')}
        title={t('badAnswer')}
        disabled={busy}
        onClick={() => void click('down')}
      >
        <ThumbsDown size={14} />
      </button>
      {message && (
        <span className={message === 'actionFailed' ? 'error-text' : undefined} role="status">{t(message)}</span>
      )}
      {asking && <ReasonForm busy={busy} onSend={explain} onSkip={() => setAsking(false)} />}
    </>
  )
}

interface FormProps {
  busy: boolean
  onSend: (reason: FeedbackReason | null, comment: string) => Promise<void>
  onSkip: () => void
}

function ReasonForm({ busy, onSend, onSkip }: FormProps) {
  const { t } = usePreferences()
  const [reason, setReason] = useState<FeedbackReason | null>(null)
  const [comment, setComment] = useState('')

  function submit(event: FormEvent) {
    event.preventDefault()
    void onSend(reason, comment.trim())
  }

  return (
    <form className="feedback-form" aria-label={t('whatWasWrong')} onSubmit={submit}>
      <strong>{t('whatWasWrong')}</strong>
      <div className="feedback-reasons">
        {FEEDBACK_REASONS.map((value) => (
          <button
            key={value}
            type="button"
            className="feedback-reason"
            aria-pressed={reason === value}
            onClick={() => setReason(reason === value ? null : value)}
          >
            {t(`reason_${value}`)}
          </button>
        ))}
      </div>
      <textarea
        dir={comment ? 'auto' : undefined}
        rows={2}
        maxLength={MAX_FEEDBACK_COMMENT}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        placeholder={t('feedbackComment')}
        aria-label={t('feedbackComment')}
      />
      <small>{t('feedbackPrivacy')}</small>
      <div className="dialog-actions">
        <button type="button" className="button-secondary" onClick={onSkip}>{t('skip')}</button>
        <button className="button-primary" disabled={busy || (!reason && !comment.trim())}>{t('send')}</button>
      </div>
    </form>
  )
}

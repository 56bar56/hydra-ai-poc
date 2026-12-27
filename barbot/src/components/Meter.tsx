interface Props {
  label: string
  value: number
  max: number
}

export function Meter({ label, value, max }: Props) {
  const percent = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return (
    <span
      className="meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
    >
      <span className={percent >= 90 ? 'meter-warning' : undefined} style={{ width: `${percent}%` }} />
    </span>
  )
}

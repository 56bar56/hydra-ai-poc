import { useEffect, useRef, useState } from 'react'
import { isWorking, useDocuments } from '../documents'

const CLICKS = 5
const MAX_PAUSE_MS = 1500
const CRACK_MS = 380
const WORKING_STATUS = '.status-processing, .status-uploading, .upload-percent'

/** Points of the lash, from the handle to the tip. The mouse is at 0,0, and a crack lands there. */
const REST = [56, 62, 44, 30, 92, 22, 86, 62, 82, 92, 104, 104, 92, 128]
const BACK = [56, 62, 62, 10, 104, -34, 128, 2, 140, 22, 160, 30, 150, 58]
const HIT = [56, 62, 48, 34, 38, 44, 26, 24, 18, 12, 8, 10, 0, 0]

const mix = (from: number[], to: number[], part: number) => from.map((value, i) => value + (to[i] - value) * part)
const toPath = ([x, y, ...curves]: number[]) => `M${x} ${y}C${curves.join(' ')}`

function lashAt(part: number): number[] {
  if (part < 0.35) return mix(REST, BACK, part / 0.35)
  if (part < 0.5) return mix(BACK, HIT, (part - 0.35) / 0.15)
  return mix(HIT, REST, (part - 0.5) / 0.5)
}

let audio: AudioContext | undefined

/** A short burst of noise. Without sound support, the whip is silent. */
function playCrack() {
  try {
    audio ??= new AudioContext()
    const buffer = audio.createBuffer(1, audio.sampleRate * 0.12, audio.sampleRate)
    const samples = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 6
    const source = new AudioBufferSourceNode(audio, { buffer })
    const filter = new BiquadFilterNode(audio, { type: 'highpass', frequency: 1400 })
    source.connect(filter).connect(new GainNode(audio, { gain: 0.35 })).connect(audio.destination)
    source.start(audio.currentTime + (CRACK_MS * 0.45) / 1000)
  } catch {
    // Only a joke, so it must never break the page.
  }
}

/**
 * Easter egg: five quick clicks on the status of a file that is being uploaded or processed give you a whip,
 * until all files are done or Escape is pressed. It does not make them any faster.
 */
export function Whip() {
  const { documents, uploads } = useDocuments()
  const working = !!documents?.some(isWorking) || uploads.some(({ error, question }) => !error && !question)
  const [start, setStart] = useState<{ x: number; y: number } | null>(null)

  if (!working && start) setStart(null)

  useEffect(() => {
    if (!working || start) return
    let clicks = 0
    let last = 0
    const onClick = (event: MouseEvent) => {
      if (!(event.target as Element).closest(WORKING_STATUS)) return
      clicks = event.timeStamp - last > MAX_PAUSE_MS ? 1 : clicks + 1
      last = event.timeStamp
      if (clicks === CLICKS) setStart({ x: event.clientX, y: event.clientY })
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [working, start])

  return start && <Lash start={start} onPutAway={() => setStart(null)} />
}

function Lash({ start, onPutAway }: { start: { x: number; y: number }; onPutAway: () => void }) {
  const whip = useRef<SVGSVGElement>(null)
  const lash = useRef<SVGPathElement>(null)
  const putAway = useRef(onPutAway)
  putAway.current = onPutAway

  useEffect(() => {
    let frame = 0
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const move = (x: number, y: number) => {
      const flip = x > window.innerWidth - 170 ? -1 : 1 // keep the handle on the screen
      whip.current!.style.transform = `translate(${x}px, ${y}px) scaleX(${flip})`
    }
    const crack = (target: Element | null) => {
      playCrack()
      if (calm) return
      cancelAnimationFrame(frame)
      const from = performance.now()
      const draw = (now: number) => {
        const part = Math.min(1, Math.max(0, (now - from) / CRACK_MS))
        lash.current?.setAttribute('d', toPath(lashAt(part)))
        if (part < 1) frame = requestAnimationFrame(draw)
      }
      frame = requestAnimationFrame(draw)
      target?.animate?.(
        [0, -5, 5, -3, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })),
        { duration: 260, delay: CRACK_MS * 0.45 },
      )
    }
    const onMove = (event: PointerEvent) => move(event.clientX, event.clientY)
    const onClick = (event: MouseEvent) => {
      if (event.detail === 0) return // pressed with the keyboard
      move(event.clientX, event.clientY)
      crack((event.target as Element).closest(WORKING_STATUS))
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') putAway.current()
    }

    move(start.x, start.y)
    crack(null)
    document.addEventListener('pointermove', onMove)
    document.addEventListener('click', onClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('click', onClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [start])

  return (
    <svg ref={whip} className="whip" data-testid="whip" aria-hidden="true" width="1" height="1">
      <path ref={lash} className="whip-lash" d={toPath(REST)} />
      <path className="whip-handle" d="M56 62L72 94" />
    </svg>
  )
}

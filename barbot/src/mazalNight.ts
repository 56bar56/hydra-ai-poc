import { LUCKY_STAR, MAZAL_STARS, starPath } from './constellation'

interface Point { x: number; y: number }
interface Particle extends Point { vx: number; vy: number; size: number; turn: number; spin: number; born: number; kind: 'star' | 'eye' | 'seed' }

export const NIGHT_READY_MS = 1700
const FLIGHT_MS = 750
const LINES_START_MS = 950
const LINE_MS = 170
const PARTICLE_MS = 3200

const GOLD = '#ffc53d'
const PAPER = '#f4f8ff'
const star = typeof Path2D === 'undefined' ? null : new Path2D(starPath(0, 0, 1))

const easeOut = (t: number) => 1 - (1 - Math.min(Math.max(t, 0), 1)) ** 4

/** Where the stars of the big M stand. */
function layout(width: number, height: number): Point[] {
  const scale = Math.min(width * 0.62, height * 0.42) / 48
  return MAZAL_STARS.map(({ x, y }) => ({ x: width / 2 + (x - 24) * scale, y: height * 0.3 + (y - 24) * scale }))
}

/**
 * Draws the night: stars rush past, then five of them fly from the logo and form an M.
 * Returns a function that throws luck into the air, and one that stops everything.
 */
export function startNight(canvas: HTMLCanvasElement, origin: Point, calm: boolean) {
  const context = canvas.getContext('2d')
  const particles: Particle[] = []
  const field = Array.from({ length: 260 }, () => ({
    angle: Math.random() * Math.PI * 2, distance: Math.random(), size: 0.4 + Math.random() ** 2 * 1.8, glow: Math.random() * 6,
  }))
  const started = performance.now()
  let before = started
  let frame = 0

  function burst(luck: number) {
    if (calm || !context) return
    const { innerWidth: width, innerHeight: height } = window
    const from = layout(width, height)
    const count = 40 + Math.round(luck * 1.6)
    for (let i = 0; i < count; i++) {
      const { x, y } = from[i % from.length]
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.6
      const speed = 0.25 + Math.random() * 0.65
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: 6 + Math.random() * 11, turn: Math.random() * 6, spin: (Math.random() - 0.5) * 0.012, born: performance.now(),
        kind: (['star', 'eye', 'seed'] as const)[i % 3],
      })
    }
  }

  function drawStar({ x, y }: Point, size: number, color: string, turn = 0) {
    if (!context || !star) return
    context.save()
    context.translate(x, y)
    context.rotate(turn)
    context.scale(size, size)
    context.fillStyle = color
    context.fill(star)
    context.restore()
  }

  function circle(x: number, y: number, radius: number, color: string) {
    context!.fillStyle = color
    context!.beginPath()
    context!.arc(x, y, radius, 0, Math.PI * 2)
    context!.fill()
  }

  /** A blue eye bead, against the evil eye. */
  function drawEye({ x, y, size }: Particle) {
    circle(x, y, size * 0.8, '#1747d1')
    circle(x, y, size * 0.52, PAPER)
    circle(x, y, size * 0.32, '#4cc9f0')
    circle(x, y, size * 0.15, '#061238')
  }

  function drawSeed({ x, y, size, turn }: Particle) {
    context!.save()
    context!.translate(x, y)
    context!.rotate(turn)
    context!.fillStyle = '#ee3158'
    context!.beginPath()
    context!.ellipse(0, 0, size * 0.32, size * 0.55, 0, 0, Math.PI * 2)
    context!.fill()
    context!.restore()
  }

  function draw(now: number) {
    if (!context) return
    const { innerWidth: width, innerHeight: height, devicePixelRatio: ratio = 1 } = window
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
    }
    const time = calm ? 60_000 : now - started
    const step = Math.min(now - before, 50)
    before = now
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)

    // The sky: fast at first, then almost still.
    const reach = Math.hypot(width, height) / 2
    const rush = calm ? 0 : 0.0016 * Math.exp(-time / 420)
    for (const item of field) {
      item.distance += (rush + (calm ? 0 : 0.000006)) * step * (0.3 + item.distance)
      if (item.distance > 1) item.distance = Math.random() * 0.2
      const x = width / 2 + Math.cos(item.angle) * item.distance * reach
      const y = height / 2 + Math.sin(item.angle) * item.distance * reach
      const trail = rush * 55_000 * item.distance
      context.globalAlpha = calm ? 0.7 : 0.45 + 0.4 * Math.sin(now / 700 + item.glow)
      if (trail > 2) {
        context.strokeStyle = PAPER
        context.lineWidth = item.size
        context.beginPath()
        context.moveTo(x, y)
        context.lineTo(x - Math.cos(item.angle) * trail, y - Math.sin(item.angle) * trail)
        context.stroke()
      } else circle(x, y, item.size, PAPER)
    }
    context.globalAlpha = 1

    // The lines of the M, one after the other.
    const places = layout(width, height)
    const drawn = (time - LINES_START_MS) / LINE_MS
    context.strokeStyle = 'rgba(134, 196, 255, 0.75)'
    context.lineWidth = 2.5
    context.lineCap = context.lineJoin = 'round'
    if (drawn > 0) {
      context.beginPath()
      context.moveTo(places[0].x, places[0].y)
      for (let i = 1; i < places.length && drawn > i - 1; i++) {
        const part = Math.min(drawn - i + 1, 1)
        context.lineTo(places[i - 1].x + (places[i].x - places[i - 1].x) * part, places[i - 1].y + (places[i].y - places[i - 1].y) * part)
      }
      context.stroke()
    }

    // Its stars, flying in from the logo.
    const scale = Math.min(width * 0.62, height * 0.42) / 48
    MAZAL_STARS.forEach(({ r }, i) => {
      const flown = easeOut((time - i * 90) / FLIGHT_MS)
      if (flown <= 0) return
      const place = { x: origin.x + (places[i].x - origin.x) * flown, y: origin.y + (places[i].y - origin.y) * flown }
      const breathing = calm ? 1 : 1 + 0.08 * Math.sin(now / 420 + i)
      const color = i === LUCKY_STAR ? GOLD : PAPER
      drawStar(place, r * scale * (0.3 + 0.7 * flown) * breathing, color, (1 - flown) * 5)
    })

    for (let i = particles.length - 1; i >= 0; i--) {
      const item = particles[i]
      const age = now - item.born
      if (age > PARTICLE_MS || item.y > height + 40) {
        particles.splice(i, 1)
        continue
      }
      item.vy += 0.0008 * step
      item.vx *= 0.995
      item.x += item.vx * step
      item.y += item.vy * step
      item.turn += item.spin * step
      context.globalAlpha = Math.min(1, (PARTICLE_MS - age) / 700)
      if (item.kind === 'star') drawStar(item, item.size, GOLD, item.turn)
      else if (item.kind === 'eye') drawEye(item)
      else drawSeed(item)
    }
    context.globalAlpha = 1
    frame = requestAnimationFrame(draw)
  }

  frame = requestAnimationFrame(draw)
  return { burst, stop: () => cancelAnimationFrame(frame) }
}

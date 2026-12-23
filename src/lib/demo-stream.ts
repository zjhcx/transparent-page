// Generates a smooth, luminous translucent aurora canvas stream
// so the user can experience dynamic vertical scaling immediately on load.

export interface DemoStreamHandle {
  stream: MediaStream
  stop: () => void
  pause: () => void
  resume: () => void
}

export function createAuroraDemoStream(width = 1280, height = 720): DemoStreamHandle {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')

  const TWO_PI = Math.PI * 2
  const FRAME_INTERVAL = 1000 / 30
  const centerX = width / 2
  const centerY = height / 2
  const minDim = Math.min(width, height)
  const ORB_TRANSPARENT = 'hsla(210, 80%, 50%, 0)'
  const TITLE_FONT = '500 22px -apple-system, BlinkMacSystemFont, "PingFang SC", system-ui, sans-serif'
  const SUBTITLE_FONT = '400 13px -apple-system, BlinkMacSystemFont, "PingFang SC", system-ui, sans-serif'

  // Pre-build static gradients once instead of allocating them on every frame
  const bgGrad = ctx?.createLinearGradient(0, 0, width, height) ?? null
  if (bgGrad) {
    bgGrad.addColorStop(0, '#09182e')
    bgGrad.addColorStop(0.5, '#0e2847')
    bgGrad.addColorStop(1, '#081a30')
  }

  const emblemGrad = ctx?.createLinearGradient(centerX - 64, centerY - 64, centerX + 64, centerY + 64) ?? null
  if (emblemGrad) {
    emblemGrad.addColorStop(0, 'rgba(255,255,255,0.26)')
    emblemGrad.addColorStop(1, 'rgba(255,255,255,0.04)')
  }

  if (ctx) {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
  }

  let rafId = 0
  let running = true
  let paused = false
  let elapsed = 0
  let lastTime = performance.now()
  let lastDrawTime = -FRAME_INTERVAL

  const orbs = [
    { x: 0.24, y: 0.34, r: 0.42, hue: 204, sat: 92, light: 64, speedX: 0.28, speedY: 0.21, phase: 0.4 },
    { x: 0.72, y: 0.36, r: 0.38, hue: 186, sat: 84, light: 68, speedX: 0.22, speedY: 0.27, phase: 2.1 },
    { x: 0.48, y: 0.72, r: 0.46, hue: 218, sat: 88, light: 58, speedX: 0.19, speedY: 0.24, phase: 3.9 },
    { x: 0.82, y: 0.74, r: 0.34, hue: 168, sat: 76, light: 62, speedX: 0.25, speedY: 0.18, phase: 5.2 },
    { x: 0.16, y: 0.76, r: 0.32, hue: 230, sat: 80, light: 66, speedX: 0.21, speedY: 0.29, phase: 1.5 },
  ]

  const drawFrame = () => {
    if (!ctx) return

    // Base luminous ocean-sky gradient
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = bgGrad ?? '#0e2847'
    ctx.fillRect(0, 0, width, height)

    // Flowing translucent orbs
    ctx.globalCompositeOperation = 'screen'
    const hueShift = Math.sin(elapsed * 0.4) * 14
    for (let i = 0; i < orbs.length; i++) {
      const orb = orbs[i]
      const cx = (orb.x + Math.sin(elapsed * orb.speedX + orb.phase) * 0.16) * width
      const cy = (orb.y + Math.cos(elapsed * orb.speedY + orb.phase) * 0.14) * height
      const radius = orb.r * minDim * (0.94 + Math.sin(elapsed * 0.9 + orb.phase) * 0.08)

      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius)
      grad.addColorStop(0, `hsla(${orb.hue + hueShift}, ${orb.sat}%, ${orb.light}%, 0.62)`)
      grad.addColorStop(0.45, `hsla(${orb.hue + 10}, ${orb.sat - 6}%, ${orb.light - 6}%, 0.26)`)
      grad.addColorStop(1, ORB_TRANSPARENT)
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.arc(cx, cy, radius, 0, TWO_PI)
      ctx.fill()
    }

    // Delicate optical caustics / flowing light ribbons
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineWidth = 2.5
    for (let i = 0; i < 4; i++) {
      ctx.beginPath()
      const baseY = height * (0.28 + i * 0.16)
      const phaseSpeed = elapsed * (0.9 + i * 0.18) + i * 1.4
      const amp = 36 + i * 8
      ctx.moveTo(0, baseY)
      for (let x = 0; x <= width; x += 24) {
        const nx = x / width
        const wave = Math.sin(nx * 5.2 + phaseSpeed) * amp + Math.cos(nx * 9.5 - elapsed * 0.6 + i) * 18
        ctx.lineTo(x, baseY + wave)
      }
      ctx.strokeStyle = `rgba(210, 240, 255, ${0.14 - i * 0.02})`
      ctx.stroke()
    }

    // Floating glass lens rings in the middle for obvious vertical scale feedback
    ctx.globalCompositeOperation = 'source-over'
    const pulse = Math.sin(elapsed * 1.4) * 16

    ctx.lineWidth = 1.5
    for (let i = 0; i < 3; i++) {
      const rx = 150 + i * 68 + pulse * 0.6
      const ry = 84 + i * 40 + pulse * 0.35
      ctx.beginPath()
      ctx.ellipse(centerX, centerY, rx, ry, 0, 0, TWO_PI)
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.22 - i * 0.06})`
      ctx.stroke()
    }

    // Crisp specular horizon ticks (batched into a single fill call)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)'
    ctx.beginPath()
    const tickCount = 24
    for (let i = 0; i < tickCount; i++) {
      const angle = (i / tickCount) * TWO_PI + elapsed * 0.18
      const px = centerX + Math.cos(angle) * (240 + Math.sin(elapsed * 2 + i) * 10)
      const py = centerY + Math.sin(angle) * (135 + Math.cos(elapsed * 2 + i) * 6)
      ctx.moveTo(px + 2.2, py)
      ctx.arc(px, py, 2.2, 0, TWO_PI)
    }
    ctx.fill()

    // Subtle center glass emblem
    ctx.fillStyle = emblemGrad ?? 'rgba(255,255,255,0.16)'
    ctx.beginPath()
    ctx.arc(centerX, centerY, 58 + pulse * 0.25, 0, TWO_PI)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'
    ctx.lineWidth = 1.5
    ctx.stroke()

    // Minimal label baked into the stream so scaling feels unmistakable
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)'
    ctx.font = TITLE_FONT
    ctx.fillText('LumenGlass', centerX, centerY - 10)

    ctx.fillStyle = 'rgba(220, 240, 255, 0.65)'
    ctx.font = SUBTITLE_FONT
    ctx.fillText('上下拖拽画面或滚轮动态缩放 · 支持本地视频 / 直链 / HLS', centerX, centerY + 18)

    // Subtle floating light specks (batched into a single fill call)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
    ctx.beginPath()
    for (let i = 0; i < 18; i++) {
      const sx = (i * 97 + elapsed * (18 + (i % 5) * 6)) % width
      const sy = (i * 53 + Math.sin(elapsed * 0.7 + i) * 60 + height) % height
      const sr = 1.2 + (i % 3) * 0.9
      ctx.moveTo(sx + sr, sy)
      ctx.arc(sx, sy, sr, 0, TWO_PI)
    }
    ctx.fill()
  }

  const render = (now: number) => {
    rafId = 0
    if (!running) return

    if (paused) {
      lastTime = now
      return
    }

    const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000))
    lastTime = now
    elapsed += dt

    // Match captureStream(30) cadence so high-refresh displays don't paint wasted frames
    if (now - lastDrawTime >= FRAME_INTERVAL - 1) {
      lastDrawTime = now
      drawFrame()
    }

    rafId = requestAnimationFrame(render)
  }

  // Paint first frame immediately so video stream starts with valid imagery
  drawFrame()
  lastDrawTime = lastTime
  rafId = requestAnimationFrame(render)

  const stream = canvas.captureStream(30)

  return {
    stream,
    stop: () => {
      running = false
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      stream.getTracks().forEach((t) => t.stop())
    },
    pause: () => {
      paused = true
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    },
    resume: () => {
      if (!running || !paused) return
      paused = false
      lastTime = performance.now()
      lastDrawTime = lastTime - FRAME_INTERVAL
      if (!rafId) {
        rafId = requestAnimationFrame(render)
      }
    },
  }
}

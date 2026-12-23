import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent,
} from 'react'
import type Hls from 'hls.js'
import {
  Activity,
  Link2,
  Maximize2,
  Minimize2,
  Moon,
  MoveVertical,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Upload,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react'

import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassCard,
  GlassTabs,
} from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { createAuroraDemoStream, type DemoStreamHandle } from '@/lib/demo-stream'
import { clamp, formatTime, isHlsUrl } from '@/lib/format'

type ScaleMode = 'manual' | 'breath' | 'pulse'
type ScaleOrigin = 'top' | 'center' | 'bottom'
type SourceKind = 'demo' | 'file' | 'url'
type ThemeMode = 'dark' | 'light'

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const
const MIN_SCALE = 0.25
const MAX_SCALE = 4

const SCALE_MODE_OPTIONS = [
  { value: 'manual' as const, label: '自由缩放', icon: <MoveVertical className="size-3.5" /> },
  { value: 'breath' as const, label: '呼吸律动', icon: <Waves className="size-3.5" /> },
  { value: 'pulse' as const, label: '音画脉冲', icon: <Activity className="size-3.5" /> },
]

const SCALE_ORIGIN_OPTIONS = [
  { value: 'top' as const, label: '顶部' },
  { value: 'center' as const, label: '中间' },
  { value: 'bottom' as const, label: '底部' },
]

const ORIGIN_CLASS_MAP: Record<ScaleOrigin, string> = {
  top: 'origin-top',
  center: 'origin-center',
  bottom: 'origin-bottom',
}

const SAMPLE_STREAMS = [
  {
    label: 'Big Buck Bunny (MP4)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
  },
  {
    label: 'Tears of Steel (MP4)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
  },
  {
    label: 'Mux 测试流 (HLS .m3u8)',
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
  },
]

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const demoRef = useRef<DemoStreamHandle | null>(null)
  const objectUrlRef = useRef<string | null>(null)

  // Web Audio analyser refs for audio-reactive vertical pulse
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null)
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null)

  // Smooth spring animation state kept in refs for 60fps transforms
  const animScaleRef = useRef(1)
  const animVelRef = useRef(0)
  const phaseRef = useRef(0)
  const dragStateRef = useRef<{
    active: boolean
    startY: number
    startScale: number
    moved: boolean
    edge: 'body' | 'top' | 'bottom'
  } | null>(null)
  const uiThrottleRef = useRef(0)
  const scaleReadoutRef = useRef<HTMLSpanElement>(null)
  const lastScaleTextRef = useRef('1.00')
  const lastTransformRef = useRef('')
  const loadTokenRef = useRef(0)
  const wakeScaleLoopRef = useRef<(() => void) | null>(null)

  // Theme & UI state
  const [theme, setTheme] = useState<ThemeMode>('dark')
  const [showPanel, setShowPanel] = useState(false)
  const [showUrlModal, setShowUrlModal] = useState(false)
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  // Video source state
  const [sourceKind, setSourceKind] = useState<SourceKind>('demo')
  const [sourceLabel, setSourceLabel] = useState('液态极光演示流')
  const [urlDraft, setUrlDraft] = useState('')

  // Playback state
  const [isPlaying, setIsPlaying] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.8)
  const [isMuted, setIsMuted] = useState(true)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [loop, setLoop] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isPip, setIsPip] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false)

  // Dynamic Vertical Scaling state
  const [scaleMode, setScaleMode] = useState<ScaleMode>('breath')
  const [scaleOrigin, setScaleOrigin] = useState<ScaleOrigin>('center')
  const [baseScaleY, setBaseScaleY] = useState(1)
  const [breathAmp, setBreathAmp] = useState(0.06)
  const [breathPeriod, setBreathPeriod] = useState(5)
  const [keepAspect, setKeepAspect] = useState(false)
  const [glassBlur, setGlassBlur] = useState(26)
  const [frameRadius, setFrameRadius] = useState(28)
  const [audioReactiveReady, setAudioReactiveReady] = useState(false)

  const toast = useCallback((msg: string) => {
    setStatusMessage(msg)
  }, [])

  useEffect(() => {
    if (!statusMessage) return
    const t = window.setTimeout(() => setStatusMessage(null), 2600)
    return () => window.clearTimeout(t)
  }, [statusMessage])

  // Sync dark class on <html> so liquid-glass components match the theme automatically
  useEffect(() => {
    const root = document.documentElement
    if (theme === 'dark') {
      root.classList.add('dark')
      root.style.colorScheme = 'dark'
    } else {
      root.classList.remove('dark')
      root.style.colorScheme = 'light'
    }
  }, [theme])

  // Clean up previous video source resources
  const teardownSource = useCallback(() => {
    loadTokenRef.current += 1
    if (hlsRef.current) {
      hlsRef.current.destroy()
      hlsRef.current = null
    }
    if (demoRef.current) {
      demoRef.current.stop()
      demoRef.current = null
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    const video = videoRef.current
    if (video) {
      video.pause()
      video.srcObject = null
      video.removeAttribute('src')
      video.load()
    }
    setErrorMessage(null)
    setCurrentTime(0)
    setDuration(0)
  }, [])

  // Load built-in real-time translucent aurora demo stream
  const loadDemoStream = useCallback(() => {
    teardownSource()
    const video = videoRef.current
    if (!video) return
    const demo = createAuroraDemoStream(1280, 720)
    demoRef.current = demo
    video.srcObject = demo.stream
    video.muted = true
    setIsMuted(true)
    setSourceKind('demo')
    setSourceLabel('液态极光演示流')
    setIsBuffering(false)
    video
      .play()
      .then(() => {
        setIsPlaying(true)
      })
      .catch(() => {
        setIsPlaying(false)
      })
    toast('已切换至液态极光实时演示流')
  }, [teardownSource, toast])

  // Initialize demo stream on mount
  useEffect(() => {
    loadDemoStream()
    return () => {
      teardownSource()
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {})
        audioCtxRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Load local video file (supports MP4, WebM, MOV, MKV, OGG, AVI, etc.)
  const loadLocalFile = useCallback(
    (file: File) => {
      teardownSource()
      const video = videoRef.current
      if (!video) return
      const url = URL.createObjectURL(file)
      objectUrlRef.current = url
      video.crossOrigin = null
      video.src = url
      video.muted = isMuted
      video.volume = volume
      video.playbackRate = playbackRate
      setSourceKind('file')
      setSourceLabel(file.name)
      setErrorMessage(null)
      setIsBuffering(true)
      video
        .play()
        .then(() => {
          setIsPlaying(true)
          setIsBuffering(false)
          toast(`正在播放：${file.name}`)
        })
        .catch(() => {
          setIsPlaying(false)
          setIsBuffering(false)
        })
    },
    [isMuted, playbackRate, teardownSource, toast, volume],
  )

  // Load remote video URL (direct MP4/WebM/MOV/OGG or HLS .m3u8)
  const loadRemoteUrl = useCallback(
    (rawUrl: string) => {
      const url = rawUrl.trim()
      if (!url) return
      teardownSource()
      const video = videoRef.current
      if (!video) return
      setErrorMessage(null)
      setIsBuffering(true)
      setSourceKind('url')
      try {
        const parsed = new URL(url)
        const lastPart = parsed.pathname.split('/').filter(Boolean).pop()
        setSourceLabel(lastPart ? decodeURIComponent(lastPart) : parsed.hostname)
      } catch {
        setSourceLabel(url.slice(0, 32))
      }

      // Apply anonymous CORS only when helpful; remote streams without CORS headers
      // will still load cleanly if we don't block them.
      video.crossOrigin = 'anonymous'

      if (isHlsUrl(url)) {
        const token = loadTokenRef.current
        const playDirectFallback = () => {
          video.src = url
          video.playbackRate = playbackRate
          video.volume = volume
          video.muted = isMuted
          video
            .play()
            .then(() => {
              setIsPlaying(true)
              setIsBuffering(false)
              toast('远程视频已开始播放')
            })
            .catch(() => {
              setIsPlaying(false)
              setIsBuffering(false)
            })
        }
        import('hls.js')
          .then(({ default: HlsCtor }) => {
            if (loadTokenRef.current !== token) return
            if (HlsCtor.isSupported()) {
              const hls = new HlsCtor({ enableWorker: true })
              hlsRef.current = hls
              hls.loadSource(url)
              hls.attachMedia(video)
              hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
                video
                  .play()
                  .then(() => {
                    setIsPlaying(true)
                    setIsBuffering(false)
                    toast('HLS 流已加载并开始播放')
                  })
                  .catch(() => {
                    setIsPlaying(false)
                    setIsBuffering(false)
                  })
              })
              hls.on(HlsCtor.Events.ERROR, (_event, data) => {
                if (data.fatal) {
                  setIsBuffering(false)
                  setErrorMessage('HLS 流加载失败，请确认地址可访问且允许跨域播放。')
                }
              })
            } else {
              playDirectFallback()
            }
          })
          .catch(() => {
            if (loadTokenRef.current !== token) return
            playDirectFallback()
          })
      } else {
        video.src = url
        video.playbackRate = playbackRate
        video.volume = volume
        video.muted = isMuted
        video
          .play()
          .then(() => {
            setIsPlaying(true)
            setIsBuffering(false)
            toast('远程视频已开始播放')
          })
          .catch(() => {
            setIsPlaying(false)
            setIsBuffering(false)
          })
      }

      setShowUrlModal(false)
    },
    [isMuted, playbackRate, teardownSource, toast, volume],
  )

  // Setup Web Audio API analyser for audio-reactive pulse mode
  const ensureAudioAnalyser = useCallback(() => {
    const video = videoRef.current
    if (!video || sourceKind === 'demo') {
      setAudioReactiveReady(false)
      return false
    }
    try {
      if (!audioCtxRef.current) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        if (!AudioCtx) return false
        audioCtxRef.current = new AudioCtx()
      }
      const ctx = audioCtxRef.current
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {})
      }
      if (!mediaSourceRef.current) {
        mediaSourceRef.current = ctx.createMediaElementSource(video)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.78
        mediaSourceRef.current.connect(analyser)
        analyser.connect(ctx.destination)
        analyserRef.current = analyser
        freqDataRef.current = new Uint8Array(analyser.frequencyBinCount)
      }
      setAudioReactiveReady(true)
      return true
    } catch {
      setAudioReactiveReady(false)
      return false
    }
  }, [sourceKind])

  useEffect(() => {
    if (scaleMode === 'pulse' && isPlaying && sourceKind !== 'demo') {
      ensureAudioAnalyser()
    }
  }, [ensureAudioAnalyser, isPlaying, scaleMode, sourceKind])

  // Real-time 60fps dynamic vertical scaling engine
  useEffect(() => {
    let rafId = 0
    let lastTime = performance.now()
    let active = true

    const writeReadout = (s: number) => {
      const text = s.toFixed(2)
      if (text !== lastScaleTextRef.current) {
        lastScaleTextRef.current = text
        if (scaleReadoutRef.current) {
          scaleReadoutRef.current.textContent = text
        }
      }
    }

    const tick = (now: number) => {
      rafId = 0
      if (!active) return

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now

      const isDragging = Boolean(dragStateRef.current?.active)
      let targetScale = baseScaleY
      const period = Math.max(0.5, breathPeriod)

      if (!isDragging && isPlaying) {
        if (scaleMode === 'breath') {
          // Pure trigonometric cosine easing: (1 - cos(θ)) / 2
          // Velocity d/dθ = sin(θ) / 2 approaches 0 at both start/trough and peak.
          phaseRef.current = (phaseRef.current + (dt * Math.PI * 2) / period) % (Math.PI * 2)
          const eased = (1 - Math.cos(phaseRef.current)) * 0.5
          targetScale = clamp(baseScaleY + eased * breathAmp, MIN_SCALE, MAX_SCALE)
        } else if (scaleMode === 'pulse') {
          phaseRef.current = (phaseRef.current + (dt * Math.PI * 2) / period) % (Math.PI * 2)
          let energy = 0
          if (analyserRef.current && freqDataRef.current && audioReactiveReady && !isMuted) {
            analyserRef.current.getByteFrequencyData(freqDataRef.current)
            // Focus on low-mid frequencies for gentle musical vertical breathing
            const bins = Math.min(28, freqDataRef.current.length)
            let sum = 0
            for (let i = 0; i < bins; i++) sum += freqDataRef.current[i]
            energy = sum / (bins * 255)
          } else {
            // Smooth trigonometric fallback wave when using demo stream or CORS-locked audio
            energy = (1 - Math.cos(phaseRef.current)) * 0.5
          }
          targetScale = clamp(baseScaleY + energy * breathAmp * 1.4, MIN_SCALE, MAX_SCALE)
        }
      }

      // Critically damped smoothing so transitions and pause/resume stay silky
      if (scaleMode === 'breath' && isPlaying && !isDragging) {
        // Follow the analytical cosine curve smoothly with zero phase lag
        const alpha = 1 - Math.exp(-dt * 12)
        animScaleRef.current = clamp(
          animScaleRef.current + (targetScale - animScaleRef.current) * alpha,
          MIN_SCALE,
          MAX_SCALE,
        )
        animVelRef.current = 0
      } else {
        const stiffness = isDragging ? 190 : scaleMode === 'pulse' ? 110 : 65
        const damping = isDragging ? 24 : scaleMode === 'pulse' ? 18 : 14
        const force = (targetScale - animScaleRef.current) * stiffness
        animVelRef.current += force * dt
        animVelRef.current *= Math.exp(-damping * dt)
        animScaleRef.current = clamp(animScaleRef.current + animVelRef.current * dt, MIN_SCALE, MAX_SCALE)
      }

      let s = animScaleRef.current
      const settled =
        !isDragging &&
        (!isPlaying || scaleMode === 'manual') &&
        Math.abs(targetScale - s) < 0.0005 &&
        Math.abs(animVelRef.current) < 0.0005

      if (settled) {
        s = animScaleRef.current = targetScale
        animVelRef.current = 0
      }

      // Directly stretch the video vertically via GPU-composited transform (scaleY)
      // Keeps the glass stage height steady (no dock jitter) and strictly locks video width.
      const videoEl = videoRef.current
      if (videoEl) {
        const transform = keepAspect ? `scale(${s})` : `scaleY(${s})`
        if (transform !== lastTransformRef.current) {
          lastTransformRef.current = transform
          videoEl.style.transform = transform
        }
      }

      // Throttle direct DOM numeric readout updates without re-rendering React
      if (settled || now - uiThrottleRef.current > 70) {
        uiThrottleRef.current = now
        writeReadout(s)
      }

      if (!settled) {
        rafId = requestAnimationFrame(tick)
      }
    }

    const wake = () => {
      if (active && rafId === 0) {
        lastTime = performance.now()
        rafId = requestAnimationFrame(tick)
      }
    }

    wakeScaleLoopRef.current = wake
    wake()
    return () => {
      active = false
      wakeScaleLoopRef.current = null
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [audioReactiveReady, baseScaleY, breathAmp, breathPeriod, isMuted, isPlaying, keepAspect, scaleMode])

  // Playback actions
  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      demoRef.current?.resume()
      video
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false))
    } else {
      demoRef.current?.pause()
      video.pause()
      setIsPlaying(false)
    }
  }, [])

  const seekBy = useCallback((delta: number) => {
    const video = videoRef.current
    if (!video || !Number.isFinite(video.duration) || sourceKind === 'demo') return
    video.currentTime = clamp(video.currentTime + delta, 0, video.duration)
  }, [sourceKind])

  const seekTo = useCallback((time: number) => {
    const video = videoRef.current
    if (!video || !Number.isFinite(video.duration) || sourceKind === 'demo') return
    video.currentTime = clamp(time, 0, video.duration)
    setCurrentTime(video.currentTime)
  }, [sourceKind])

  const toggleMute = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    const next = !isMuted
    video.muted = next
    setIsMuted(next)
  }, [isMuted])

  const handleVolumeChange = useCallback((next: number) => {
    const video = videoRef.current
    const v = clamp(next, 0, 1)
    setVolume(v)
    if (video) {
      video.volume = v
      if (v > 0 && isMuted) {
        video.muted = false
        setIsMuted(false)
      }
      if (v === 0) {
        video.muted = true
        setIsMuted(true)
      }
    }
  }, [isMuted])

  const cycleSpeed = useCallback(() => {
    const idx = SPEEDS.indexOf(playbackRate as (typeof SPEEDS)[number])
    const next = SPEEDS[(idx + 1) % SPEEDS.length]
    setPlaybackRate(next)
    if (videoRef.current) {
      videoRef.current.playbackRate = next
    }
    toast(`倍速已切换至 ${next}×`)
  }, [playbackRate, toast])

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current
    if (!el) return
    if (!document.fullscreenElement) {
      await el.requestFullscreen().catch(() => {})
    } else {
      await document.exitFullscreen().catch(() => {})
    }
  }, [])

  const togglePip = useCallback(async () => {
    const video = videoRef.current
    if (!video || !document.pictureInPictureEnabled) {
      toast('当前浏览器不支持画中画模式')
      return
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture()
      } else {
        await video.requestPictureInPicture()
      }
    } catch {
      toast('无法进入画中画模式')
    }
  }, [toast])

  const resetScale = useCallback(() => {
    phaseRef.current = 0
    setBaseScaleY(1)
    setBreathAmp(0.06)
    setBreathPeriod(5)
    setScaleOrigin('center')
    toast('已重置纵向缩放至 1.00×（中心 / 周期 5s）')
  }, [toast])

  // Listen to fullscreen & PiP changes
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    const video = videoRef.current
    const onEnterPip = () => setIsPip(true)
    const onLeavePip = () => setIsPip(false)
    document.addEventListener('fullscreenchange', onFs)
    video?.addEventListener('enterpictureinpicture', onEnterPip)
    video?.addEventListener('leavepictureinpicture', onLeavePip)
    return () => {
      document.removeEventListener('fullscreenchange', onFs)
      video?.removeEventListener('enterpictureinpicture', onEnterPip)
      video?.removeEventListener('leavepictureinpicture', onLeavePip)
    }
  }, [])

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      if (e.code === 'Space') {
        e.preventDefault()
        togglePlay()
      } else if (e.code === 'ArrowUp') {
        e.preventDefault()
        setBaseScaleY((s) => clamp(Number((s + 0.08).toFixed(2)), MIN_SCALE, MAX_SCALE))
      } else if (e.code === 'ArrowDown') {
        e.preventDefault()
        setBaseScaleY((s) => clamp(Number((s - 0.08).toFixed(2)), MIN_SCALE, MAX_SCALE))
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault()
        seekBy(-5)
      } else if (e.code === 'ArrowRight') {
        e.preventDefault()
        seekBy(5)
      } else if (e.key.toLowerCase() === 'm') {
        toggleMute()
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen()
      } else if (e.key.toLowerCase() === 'r') {
        resetScale()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [resetScale, seekBy, toggleFullscreen, toggleMute, togglePlay])

  // Vertical drag gesture handlers (body, top handle, bottom handle)
  const beginVerticalDrag = useCallback(
    (edge: 'body' | 'top' | 'bottom') => (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      dragStateRef.current = {
        active: true,
        startY: e.clientY,
        startScale: baseScaleY,
        moved: false,
        edge,
      }
      wakeScaleLoopRef.current?.()
    },
    [baseScaleY],
  )

  const onVerticalDragMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current
    if (!drag?.active) return
    const dy = e.clientY - drag.startY
    if (Math.abs(dy) > 4) drag.moved = true
    // Pulling top handle UP expands; pulling bottom handle DOWN expands; dragging body UP expands
    const signed = drag.edge === 'bottom' ? dy : -dy
    const next = clamp(drag.startScale + signed / 210, MIN_SCALE, MAX_SCALE)
    setBaseScaleY(Number(next.toFixed(2)))
  }, [])

  const onVerticalDragEnd = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const drag = dragStateRef.current
      if (!drag) return
      const wasClick = !drag.moved && drag.edge === 'body'
      dragStateRef.current = null
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
      if (wasClick) {
        togglePlay()
      }
    },
    [togglePlay],
  )

  // Wheel zoom on video frame
  const onStageWheel = useCallback((e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    const delta = -e.deltaY * 0.0014
    setBaseScaleY((s) => clamp(Number((s + delta).toFixed(2)), MIN_SCALE, MAX_SCALE))
  }, [])

  // Window-wide file drag & drop
  const onDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!isDraggingFile) setIsDraggingFile(true)
  }, [isDraggingFile])

  const onDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return
    setIsDraggingFile(false)
  }, [])

  const onDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setIsDraggingFile(false)
      const file = e.dataTransfer.files?.[0]
      if (file) {
        loadLocalFile(file)
      }
    },
    [loadLocalFile],
  )

  const glassStyle = useMemo(
    () => ({
      backdropFilter: `blur(${glassBlur}px) saturate(${theme === 'dark' ? 1.55 : 1.7})`,
      WebkitBackdropFilter: `blur(${glassBlur}px) saturate(${theme === 'dark' ? 1.55 : 1.7})`,
    }),
    [glassBlur, theme],
  )

  const glassFrameStyle = useMemo(
    () => ({
      ...glassStyle,
      borderRadius: `${frameRadius}px`,
    }),
    [glassStyle, frameRadius],
  )

  const progressPct = duration > 0 ? clamp((currentTime / duration) * 100, 0, 100) : 0
  const isDark = theme === 'dark'

  return (
    <div
      ref={containerRef}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`relative flex h-[100svh] w-full flex-col overflow-hidden transition-colors duration-500 ${
        isDark ? 'ambient-backdrop text-white' : 'ambient-backdrop-light text-slate-900'
      }`}
    >
      {/* Hidden local video file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mkv,.mov,.avi,.flv,.wmv,.m4v,.webm,.m3u8"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) loadLocalFile(file)
          e.target.value = ''
        }}
      />

      {/* Fullscreen Video Background Layer */}
      <div
        ref={stageRef}
        onWheel={onStageWheel}
        onPointerDown={beginVerticalDrag('body')}
        onPointerMove={onVerticalDragMove}
        onPointerUp={onVerticalDragEnd}
        onPointerCancel={onVerticalDragEnd}
        className="fixed inset-0 z-0 h-full w-full cursor-ns-resize overflow-hidden select-none"
      >
        <video
          ref={videoRef}
          playsInline
          loop={loop}
          muted={isMuted}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onWaiting={() => setIsBuffering(true)}
          onPlaying={() => setIsBuffering(false)}
          onTimeUpdate={(e) => {
            if (sourceKind !== 'demo') {
              setCurrentTime(e.currentTarget.currentTime)
            }
          }}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration
            setDuration(Number.isFinite(dur) ? dur : 0)
            setIsBuffering(false)
          }}
          onError={() => {
            if (sourceKind !== 'demo') {
              setIsBuffering(false)
              setErrorMessage('视频无法加载，请检查格式、网络或跨域权限。')
            }
          }}
          className={`h-full w-full select-none will-change-transform ${ORIGIN_CLASS_MAP[scaleOrigin]} ${
            keepAspect ? 'object-cover' : 'object-fill'
          }`}
        />
        {/* Subtle top/bottom edge scrims so floating glass chrome stays crisp over bright scenes */}
        <div
          aria-hidden="true"
          className={`pointer-events-none fixed inset-x-0 top-0 h-28 bg-gradient-to-b ${
            isDark ? 'from-black/38 to-transparent' : 'from-white/30 to-transparent'
          }`}
        />
        <div
          aria-hidden="true"
          className={`pointer-events-none fixed inset-x-0 bottom-0 h-44 bg-gradient-to-t ${
            isDark ? 'from-black/48 to-transparent' : 'from-white/36 to-transparent'
          }`}
        />
      </div>

      {/* Top Translucent Glass Navigation Bar */}
      <header className="relative z-30 mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 pt-4 pb-2 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div
            style={glassStyle}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border ${
              isDark
                ? 'border-white/25 bg-white/12 shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]'
                : 'border-white/80 bg-white/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
            }`}
          >
            <Sparkles className={`size-5 ${isDark ? 'text-sky-200' : 'text-sky-600'}`} />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold tracking-tight drop-shadow-sm sm:text-lg">
              LumenGlass
            </h1>
            <p
              className={`truncate text-xs ${
                isDark ? 'text-white/75' : 'text-slate-700'
              }`}
            >
              {sourceLabel}
            </p>
          </div>
          {/* Live Scale Telemetry Pill */}
          <div className="hidden items-center gap-1.5 rounded-full border border-white/25 bg-black/28 px-3 py-1 text-xs font-medium text-white shadow-sm backdrop-blur-xl md:flex">
            <MoveVertical className="size-3.5 text-sky-300" />
            <span
              ref={scaleReadoutRef}
              className="min-w-[2.6rem] text-right font-mono tabular-nums text-white"
            >
              1.00
            </span>
            <span className="text-white/75">×</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <GlassButtonGroup
            aria-label="画面快捷操作"
            size="sm"
            material="clear"
            tint={isDark ? 0.2 : 0.65}
          >
            {sourceKind !== 'demo' && (
              <>
                <GlassButtonGroupItem onClick={loadDemoStream}>
                  返回演示流
                </GlassButtonGroupItem>
                <GlassButtonGroupSeparator />
              </>
            )}
            <GlassButtonGroupItem onClick={resetScale} title="重置缩放 (R)">
              重置
            </GlassButtonGroupItem>
          </GlassButtonGroup>
          <GlassButton
            size="sm"
            tint={isDark ? 0.18 : 0.6}
            onClick={() => fileInputRef.current?.click()}
            icon={<Upload />}
            iconPosition="start"
          >
            本地视频
          </GlassButton>
          <GlassButton
            size="sm"
            tint={isDark ? 0.18 : 0.6}
            onClick={() => setShowUrlModal((v) => !v)}
            icon={<Link2 />}
            iconPosition="start"
          >
            <span className="hidden sm:inline">视频链接</span>
          </GlassButton>
          <GlassButton
            size="sm"
            tint={isDark ? 0.18 : 0.6}
            aria-label="切换光学与缩放面板"
            onClick={() => setShowPanel((v) => !v)}
            icon={<SlidersHorizontal />}
            iconPosition="start"
          >
            <span className="hidden md:inline">调节</span>
          </GlassButton>
          <GlassButton
            size="sm"
            tint={isDark ? 0.18 : 0.6}
            aria-label="切换通透主题"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            className="!px-2.5"
          >
            {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </GlassButton>
        </div>
      </header>

      {/* Open Center Area so Fullscreen Video Background is Completely Unobstructed */}
      <div className="pointer-events-none relative z-10 flex flex-1 items-center justify-center px-4">
        {isBuffering && (
          <div className="flex items-center justify-center rounded-full border border-white/25 bg-black/28 p-4 backdrop-blur-xl">
            <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/30 border-t-white" />
          </div>
        )}
        {errorMessage && (
          <div className="pointer-events-auto max-w-md rounded-2xl border border-rose-300/35 bg-rose-950/70 px-4 py-3 text-center text-xs text-rose-100 backdrop-blur-xl">
            {errorMessage}
          </div>
        )}
        {statusMessage && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border border-white/25 bg-black/45 px-4 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-xl">
            {statusMessage}
          </div>
        )}
      </div>

      {/* Bottom Floating Glass Controls Stack */}
      <main className="relative z-20 mx-auto flex w-full max-w-6xl flex-col items-center gap-3 px-4 pb-2 sm:px-6">
        {/* Floating Translucent Transport Dock */}
        <GlassCard
          live
          blur={glassBlur}
          tint={isDark ? 0.22 : 0.52}
          style={glassFrameStyle}
          className="relative z-20 w-full px-4 py-2.5 sm:px-5"
        >
          {/* Progress Bar */}
          <div className="mb-2.5 flex items-center gap-3">
            <span
              className={`w-11 shrink-0 font-mono text-[11px] tabular-nums ${
                isDark ? 'text-white/75' : 'text-slate-700'
              }`}
            >
              {sourceKind === 'demo' ? 'LIVE' : formatTime(currentTime)}
            </span>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={duration || 100}
              aria-valuenow={currentTime}
              onClick={(e) => {
                if (sourceKind === 'demo' || duration <= 0) return
                const rect = e.currentTarget.getBoundingClientRect()
                const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1)
                seekTo(ratio * duration)
              }}
              className={`relative h-2 flex-1 overflow-hidden rounded-full ${
                sourceKind === 'demo' ? 'cursor-default' : 'cursor-pointer'
              } ${isDark ? 'bg-white/16' : 'bg-slate-900/12'}`}
            >
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-sky-400 to-cyan-200 transition-[width] duration-100"
                style={{ width: sourceKind === 'demo' ? '100%' : `${progressPct}%` }}
              />
            </div>
            <span
              className={`w-11 shrink-0 text-right font-mono text-[11px] tabular-nums ${
                isDark ? 'text-white/75' : 'text-slate-700'
              }`}
            >
              {sourceKind === 'demo' ? '60fps' : formatTime(duration)}
            </span>
          </div>

          {/* Transport Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left: Mode Switcher Tabs */}
            <GlassTabs<ScaleMode>
              aria-label="动态缩放模式"
              size="sm"
              value={scaleMode}
              onValueChange={setScaleMode}
              options={SCALE_MODE_OPTIONS}
              highlightClassName={isDark ? 'bg-white/24' : 'bg-white shadow-sm'}
            />

            {/* Center: Playback Transport */}
            <GlassButtonGroup
              aria-label="播放控制"
              size="md"
              material="clear"
              tint={isDark ? 0.22 : 0.72}
            >
              <GlassButtonGroupItem
                aria-label="后退 5 秒"
                disabled={sourceKind === 'demo'}
                onClick={() => seekBy(-5)}
                title="后退 5 秒 (←)"
              >
                <RotateCcw className="size-4" />
              </GlassButtonGroupItem>
              <GlassButtonGroupSeparator />
              <GlassButtonGroupItem
                aria-label={isPlaying ? '暂停' : '播放'}
                onClick={togglePlay}
                title="播放/暂停 (Space)"
                className="min-w-[44px]"
              >
                {isPlaying ? <Pause className="size-4" /> : <Play className="size-4 translate-x-0.5" />}
              </GlassButtonGroupItem>
              <GlassButtonGroupSeparator />
              <GlassButtonGroupItem
                aria-label="前进 5 秒"
                disabled={sourceKind === 'demo'}
                onClick={() => seekBy(5)}
                title="前进 5 秒 (→)"
              >
                <RotateCw className="size-4" />
              </GlassButtonGroupItem>
            </GlassButtonGroup>

            {/* Right: Volume RangeSlider, Speed, PiP, Fullscreen */}
            <div className="flex items-center gap-2.5">
              <div className="hidden w-24 sm:block">
                <RangeSlider
                  label=""
                  showValue={false}
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  min={0}
                  max={1}
                  step={0.02}
                  size="sm"
                  theme={theme}
                  color="#3291FF"
                  restFrost={0.95}
                />
              </div>
              <GlassButtonGroup
                aria-label="辅助控制"
                size="sm"
                material="clear"
                tint={isDark ? 0.22 : 0.72}
              >
                <GlassButtonGroupItem
                  aria-label={isMuted ? '取消静音' : '静音'}
                  onClick={toggleMute}
                  title="静音 (M)"
                >
                  {isMuted || volume === 0 ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                </GlassButtonGroupItem>
                <GlassButtonGroupSeparator />
                <GlassButtonGroupItem
                  onClick={cycleSpeed}
                  title="切换倍速"
                  className="font-mono text-xs tabular-nums"
                >
                  {playbackRate}×
                </GlassButtonGroupItem>
                <GlassButtonGroupSeparator className="hidden sm:block" />
                <GlassButtonGroupItem
                  onClick={togglePip}
                  title="画中画"
                  aria-label="画中画"
                  className={`hidden sm:inline-flex ${isPip ? 'text-sky-400' : ''}`}
                >
                  <PictureInPicture2 className="size-4" />
                </GlassButtonGroupItem>
                <GlassButtonGroupSeparator />
                <GlassButtonGroupItem
                  onClick={toggleFullscreen}
                  title="全屏 (F)"
                  aria-label="全屏"
                >
                  {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
                </GlassButtonGroupItem>
              </GlassButtonGroup>
            </div>
          </div>
        </GlassCard>

        {/* Collapsible Optical & Dynamic Vertical Scaling Control Panel */}
        {showPanel && (
          <GlassCard
            live
            blur={glassBlur}
            tint={isDark ? 0.2 : 0.48}
            style={glassFrameStyle}
            className="relative z-10 w-full p-4"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <RangeSlider
                label="纵向缩放基准"
                value={baseScaleY}
                onChange={setBaseScaleY}
                min={MIN_SCALE}
                max={MAX_SCALE}
                step={0.01}
                size="sm"
                theme={theme}
                color="#3291FF"
                restFrost={0.92}
              />
              <RangeSlider
                label="动态缩放幅度"
                value={breathAmp}
                onChange={setBreathAmp}
                min={0.01}
                max={1.5}
                step={0.01}
                size="sm"
                theme={theme}
                color="#38bdf8"
                restFrost={0.92}
              />
              <RangeSlider
                label="缓动周期 (秒)"
                value={breathPeriod}
                onChange={setBreathPeriod}
                min={0.5}
                max={20}
                step={0.5}
                size="sm"
                theme={theme}
                color="#22d3ee"
                restFrost={0.92}
              />
            </div>

            <div className="mt-4 grid grid-cols-1 items-center gap-4 md:grid-cols-2">
              <RangeSlider
                label="玻璃实时模糊 (px)"
                value={glassBlur}
                onChange={setGlassBlur}
                min={0}
                max={64}
                step={1}
                size="sm"
                theme={theme}
                color="#60a5fa"
                restFrost={0.92}
              />
              <RangeSlider
                label="玻璃圆角柔度 (px)"
                value={frameRadius}
                onChange={setFrameRadius}
                min={8}
                max={48}
                step={1}
                size="sm"
                theme={theme}
                color="#60a5fa"
                restFrost={0.92}
              />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-white/12 pt-4">
              <div className="flex items-center gap-3">
                <span
                  className={`text-[13px] font-medium ${
                    isDark ? 'text-white' : 'text-neutral-900'
                  }`}
                >
                  缩放中心
                </span>
                <GlassTabs<ScaleOrigin>
                  aria-label="缩放中心"
                  size="sm"
                  value={scaleOrigin}
                  onValueChange={setScaleOrigin}
                  options={SCALE_ORIGIN_OPTIONS}
                  highlightClassName={isDark ? 'bg-white/24' : 'bg-white shadow-sm'}
                />
              </div>
              <div className="flex flex-wrap items-center gap-6">
                <Switch
                  label="等比联动宽度"
                  description="关闭时仅上下缩放，宽度不变"
                  checked={keepAspect}
                  onChange={setKeepAspect}
                  size="sm"
                  theme={theme}
                  color="#3291FF"
                />
                <Switch
                  label="循环播放"
                  checked={loop}
                  onChange={setLoop}
                  size="sm"
                  theme={theme}
                  color="#3291FF"
                />
              </div>
            </div>
          </GlassCard>
        )}
      </main>

      {/* URL Input Overlay Modal */}
      {showUrlModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
          onClick={() => setShowUrlModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="播放任意视频链接"
            style={glassStyle}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg rounded-[28px] border p-6 shadow-2xl ${
              isDark
                ? 'border-white/25 bg-[#121a28]/80 text-white'
                : 'border-white/90 bg-white/82 text-slate-900'
            }`}
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Link2 className="size-4 text-sky-400" />
                <h2 className="text-base font-semibold">播放任意视频链接</h2>
              </div>
              <GlassButton
                size="sm"
                tint={isDark ? 0.18 : 0.6}
                aria-label="关闭"
                onClick={() => setShowUrlModal(false)}
                className="!w-8 !px-0"
              >
                <X className="size-4" />
              </GlassButton>
            </div>
            <p className={`mb-4 text-xs leading-relaxed ${isDark ? 'text-white/65' : 'text-slate-600'}`}>
              支持直链 MP4 / WebM / MOV / OGG 及 HLS 直播流（.m3u8）。也可直接拖拽本地视频文件到页面任意位置播放。
            </p>
            <form
              className="flex flex-col gap-3 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault()
                loadRemoteUrl(urlDraft)
              }}
            >
              <GlassInput
                value={urlDraft}
                onValueChange={(next) => setUrlDraft(next)}
                placeholder="https://example.com/video.mp4 或 .m3u8"
                clearLabel="清空"
                className="w-full flex-1"
              />
              <GlassButton type="submit" size="md" tint={0.85} className="bg-[#3291FF] text-white">
                加载播放
              </GlassButton>
            </form>

            <div className="mt-5">
              <p className={`mb-2 text-[11px] font-medium ${isDark ? 'text-white/55' : 'text-slate-500'}`}>
                快速测试示例：
              </p>
              <div className="flex flex-wrap gap-2">
                {SAMPLE_STREAMS.map((sample) => (
                  <GlassButton
                    key={sample.url}
                    size="sm"
                    tint={isDark ? 0.16 : 0.68}
                    onClick={() => {
                      setUrlDraft(sample.url)
                      loadRemoteUrl(sample.url)
                    }}
                    className="!font-medium"
                  >
                    {sample.label}
                  </GlassButton>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Drag & Drop File Overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-sky-950/35 backdrop-blur-md">
          <div className="flex flex-col items-center gap-3 rounded-[32px] border border-white/40 bg-white/15 px-10 py-8 text-center text-white shadow-2xl">
            <Upload className="size-10 text-sky-200" />
            <p className="text-lg font-semibold">松开即可播放本地视频</p>
            <p className="text-xs text-white/75">支持 MP4 / WebM / MOV / MKV / OGG 等格式</p>
          </div>
        </div>
      )}

      {/* Compact Shortcut Hint Footer */}
      <footer
        className={`relative z-10 pb-4 text-center text-[11px] ${
          isDark ? 'text-white/40' : 'text-slate-500/80'
        }`}
      >
        空格 播放/暂停 · 上下拖拽或滚轮 缩放 · ↑↓ 微调 · ←→ 快进/快退 · M 静音 · F 全屏 · R 重置
      </footer>
    </div>
  )
}

import { useEffect, useRef } from 'react'
import { getSharedAnimationScheduler, Group, Img, ImgEvent, type Object2D } from '@dx/canvas'
import { createBinding, type Binding, type Point, type Sample } from './model'
import { Presentation, applyFrame } from './preview/presentation'
import { visitObjects } from './validation'

type Preview = { target: Object2D, rule: Binding, sample: Sample, point: Point, playing: boolean, closed?: Sample }

let nextMotionAuditionSeq = 0

/** A detached, single-rule audition. Use the production renderer, never install
 * animation hooks on a selectable editor object or start a monitoring runtime. */
export function MotionCanvas({ target, rule, sample, point, playing, closed }: Preview) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const update = useRef<(binding: Binding, sample: Sample, playing: boolean, closed?: Sample) => void>()
  const trackIdRef = useRef<string>('')
  if (!trackIdRef.current) trackIdRef.current = `motion-audition-${++nextMotionAuditionSeq}`
  const kind = rule.effect
  useEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext('2d')!
    const scheduler = getSharedAnimationScheduler()
    const trackId = trackIdRef.current
    const copy = structuredClone(target.toJSON())
    visitObjects([copy], item => {
      item.userData = { ...item.userData }
      delete item.userData.bindings
      delete item.userData.connections
    })
    const binding = createBinding(point.id, kind)
    copy.userData.bindings = [binding]
    const stage = Group.one({ children: [copy], enableCamera: false })
    const views = Presentation.install(stage, new Map([[point.id, point]]))
    const { x, y, width, height } = stage.children[0].bounds
    if (![x, y, width, height].every(Number.isFinite) || !(width || height)) {
      ctx.clearRect(0, 0, el.width, el.height)
      for (const view of views) view.destroy()
      stage.destroy()
      return
    }
    const turning = kind === 'rotate'
    const size = Math.hypot(width, height)
    const scale = Math.min(2, 212 / (turning ? size : width), 78 / (turning ? size : height))
    let elapsed = 0, enabled = false, visible = false
    const paint = () => {
      ctx.clearRect(0, 0, el.width, el.height)
      applyFrame(views, elapsed / 1000)
      ctx.save()
      ctx.translate(el.width / 2, el.height / 2)
      ctx.scale(scale * 2, scale * 2)
      ctx.translate(-x, -y)
      stage.draw(ctx)
      ctx.restore()
    }
    const sync = () => {
      scheduler.removeTrack(trackId)
      if (!visible) return
      paint()
      if (enabled && views.some(view => view.animated)) {
        scheduler.addTrack({
          id: trackId,
          targetFps: 30,
          layer: 'base',
          respectReducedMotion: false,
          tick: (_now, dtMs) => {
            if (!visible || !enabled) return false
            elapsed += Math.min(100, Math.max(0, dtMs))
            paint()
            return true
          }
        })
      }
    }
    const observer = new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting
      sync()
    })
    observer.observe(el)
    stage.traverse(item => { if (item instanceof Img) item.addEventListener(ImgEvent.LOAD, sync) })
    update.current = (next, reading, play, status) => {
      enabled = play
      delete binding.followSign
      delete binding.variant
      delete binding.closedPointId
      Object.assign(binding, next)
      const snapshot = { samples: { [point.id]: reading }, history: {}, alarms: [], overrides: {}, sources: {} }
      if (next.closedPointId && status) snapshot.samples[next.closedPointId] = status
      for (const view of views) view.update(snapshot)
      sync()
    }
    return () => {
      update.current = undefined
      visible = false
      observer.disconnect()
      scheduler.removeTrack(trackId)
      stage.traverse(item => { if (item instanceof Img) item.removeEventListener(ImgEvent.LOAD, sync) })
      for (const view of views) view.destroy()
      stage.destroy()
    }
  }, [target, kind, point])
  useEffect(() => { update.current?.(rule, sample, playing, closed) }, [rule, sample, playing, target, point, closed])
  return <canvas width={496} height={200} ref={canvas} aria-label="动效试播" />
}

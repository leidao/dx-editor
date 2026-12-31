import {
  Component,
  createElement,
  lazy,
  Suspense,
  type ComponentProps,
  type ComponentType,
  type ErrorInfo,
  type ReactNode
} from 'react'
import { App as AntApp } from 'antd'

export const LAZY_CHUNK_ERROR_TEXT = '模块加载失败，请检查网络或刷新页面后重试'
const ERROR_TOAST_THROTTLE_MS = 300
let lastErrorToastAt = 0
let retrySeq = 0

const failedResetters = new Set<() => void>()

function clearFailedLazyChunks(): void {
  for (const reset of failedResetters) {
    reset()
  }
  failedResetters.clear()
}

function extractSameOriginModuleUrl(error: unknown): string | null {
  if (typeof window === 'undefined') return null
  const msg = error instanceof Error ? error.message : String(error ?? '')
  const match = msg.match(/https?:\/\/[^\s'")]+/)
  if (!match) return null
  try {
    const parsed = new URL(match[0])
    if (parsed.origin !== window.location.origin) return null
    parsed.searchParams.delete('dx_retry')
    return parsed.href
  } catch {
    return null
  }
}

function cleanupFailedPreloadLinks(error: unknown): void {
  if (typeof document === 'undefined') return
  const msg = error instanceof Error ? error.message : String(error ?? '')
  const cssMatch = msg.match(/Unable to preload CSS for (\S+)/)
  if (cssMatch?.[1]) {
    document
      .querySelectorAll(`link[rel="stylesheet"][href="${cssMatch[1]}"]`)
      .forEach(el => el.remove())
  }
}

/**
 * 可恢复的按需组件加载封装：
 * 原生 React.lazy 与浏览器 ES Module Map 均会缓存失败状态；当 ErrorBoundary 捕获异常后清理失败实例，
 * 并在下次重试时对已失败的同源模块附加 cache-bust 参数重新发起真实网络请求，无需刷新整页。
 */
export function lazyRecoverable<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): ComponentType<ComponentProps<T>> {
  let current: ComponentType<ComponentProps<T>> | null = null
  let lastFailedUrl: string | null = null

  const loadModule = async (): Promise<{ default: T }> => {
    try {
      return await factory()
    } catch (error) {
      cleanupFailedPreloadLinks(error)
      const failedUrl = extractSameOriginModuleUrl(error) ?? lastFailedUrl
      if (lastFailedUrl && failedUrl) {
        const sep = failedUrl.includes('?') ? '&' : '?'
        const bustUrl = `${failedUrl}${sep}dx_retry=${++retrySeq}`
        return (await import(/* @vite-ignore */ bustUrl)) as { default: T }
      }
      throw error
    }
  }

  const getTarget = (): ComponentType<ComponentProps<T>> => {
    if (!current) {
      const instance = lazy(() =>
        loadModule().catch(error => {
          const detectedUrl = extractSameOriginModuleUrl(error)
          failedResetters.add(() => {
            if (detectedUrl) {
              lastFailedUrl = detectedUrl
            }
            if (current === instance) {
              current = null
            }
          })
          throw error
        })
      ) as unknown as ComponentType<ComponentProps<T>>
      current = instance
    }
    return current
  }

  function RecoverableLazyComponent(props: ComponentProps<T>) {
    return createElement(getTarget(), props)
  }

  return RecoverableLazyComponent
}

type InnerBoundaryProps = {
  children: ReactNode
  onError?: (error: unknown) => void
  reportError: () => void
}

type InnerBoundaryState = {
  hasError: boolean
}

class LazyChunkErrorBoundary extends Component<InnerBoundaryProps, InnerBoundaryState> {
  state: InnerBoundaryState = { hasError: false }

  static getDerivedStateFromError(): InnerBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: unknown, _info: ErrorInfo): void {
    clearFailedLazyChunks()
    this.props.reportError()
    this.props.onError?.(error)
  }

  componentDidUpdate(prevProps: InnerBoundaryProps): void {
    if (this.state.hasError && prevProps.children !== this.props.children) {
      this.setState({ hasError: false })
    }
  }

  render(): ReactNode {
    if (this.state.hasError) return null
    return <Suspense fallback={null}>{this.props.children}</Suspense>
  }
}

export function LazyChunkBoundary({
  children,
  onError
}: {
  children: ReactNode
  onError?: (error: unknown) => void
}) {
  const { message } = AntApp.useApp()
  const reportError = () => {
    const now = Date.now()
    if (now - lastErrorToastAt < ERROR_TOAST_THROTTLE_MS) return
    lastErrorToastAt = now
    message.error(LAZY_CHUNK_ERROR_TEXT)
  }
  return (
    <LazyChunkErrorBoundary onError={onError} reportError={reportError}>
      {children}
    </LazyChunkErrorBoundary>
  )
}

export default LazyChunkBoundary

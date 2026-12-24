/**
 * 运行预览默认视野边界限制偏好（纯内存轻量状态，零 localStorage 副作用，兼容独立只读 Viewer 模式）。
 * 默认开启（true）：所有案例在预览时自动收敛最小/最大缩放倍率并防止画幅拖出可视窗口。
 */
let previewBoundsLimitDefault = true

export function getPreviewBoundsLimit(): boolean {
  return previewBoundsLimitDefault
}

export function setPreviewBoundsLimit(enabled: boolean): void {
  previewBoundsLimitDefault = Boolean(enabled)
}

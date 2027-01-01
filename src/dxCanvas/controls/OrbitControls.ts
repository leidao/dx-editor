import {
  ViewportController,
  type ViewportControllerOptions,
  type ViewportSceneHost
} from './ViewportController'

export type { FitPadding } from './viewportClamp'

/**
 * 历史拼写薄兼容适配器：完整继承统一 ViewportController，
 * 确保既有白盒单测（OrbitControler / controls.stage / editor.orbitControler）与外部导入 100% 零破坏。
 */
export class OrbitControler extends ViewportController {
  constructor(scene: ViewportSceneHost, option: ViewportControllerOptions = {}) {
    super(scene, option)
  }
}

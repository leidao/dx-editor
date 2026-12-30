import type { Locate } from '@/dxEditor/layerAccess'
import ToolBtn from './components/toolBtn'
import ToolZoom from './components/toolZoom'
import SearchDialog from './searchDialog'

export function FloatingDock() {
  return (
    <div className="dx-floating-dock">
      <ToolBtn />
    </div>
  )
}

export function ZoomCapsule() {
  return (
    <div className="dx-zoom-capsule">
      <ToolZoom />
    </div>
  )
}

export { SearchDialog }

export default function ToolBar({ onLocate }: { onLocate?: Locate }) {
  return (
    <>
      <FloatingDock />
      <ZoomCapsule />
      <SearchDialog onLocate={onLocate} />
    </>
  )
}

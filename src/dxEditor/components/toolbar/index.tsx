import type { Locate } from '@/dxEditor/layerAccess'
import ToolBtn from './components/toolBtn'
import ToolZoom from './components/toolZoom'
import SearchDialog from './searchDialog'

export default function ToolBar({ onLocate }: { onLocate?: Locate }) {
  return <div className="dx-tool-row">
    <ToolBtn />
    <ToolZoom />
    <SearchDialog onLocate={onLocate} />
  </div>
}

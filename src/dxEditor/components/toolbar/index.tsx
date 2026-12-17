import ToolBtn from './components/toolBtn'
import ToolZoom from './components/toolZoom'
import SearchDialog from './searchDialog'

export default function ToolBar() {
  return <div className="dx-tool-row">
    <ToolBtn />
    <ToolZoom />
    <SearchDialog />
  </div>
}

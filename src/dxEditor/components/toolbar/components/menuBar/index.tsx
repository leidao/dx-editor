import File from './file'
import Edit from './edit'
import Insert from './insert'
import Format from './format'
import View from './view'
import Preferences from './preferences'

export default function MenuBar({ onCanvas }: { onCanvas: () => void }) {
  return <nav aria-label="工程菜单" className="dx-menu">
    <File />
    <Edit />
    <Insert />
    <Format />
    <View />
    <Preferences onCanvas={onCanvas} />
  </nav>
}

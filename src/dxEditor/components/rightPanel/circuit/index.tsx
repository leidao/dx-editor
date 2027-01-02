import { Img } from '@dx/canvas'
import GeometrySetting from '../geometry'

const CircuitSetting = ({ selectList }: { selectList: Img[] }) =>
  <GeometrySetting selectList={selectList} title="图元" />

export default CircuitSetting

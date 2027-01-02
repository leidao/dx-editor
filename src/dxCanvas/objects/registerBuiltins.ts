import { bindBuiltinsInitializer, Creator } from '../utils/Creator'
import { Box } from './Box'
import { Ellipse } from './Ellipse'
import { Group } from './Group'
import { Img } from './Img'
import { Line } from './Line'
import { Rect } from './Rect'
import { Text } from './Text'
import { VectorPath } from './VectorPath'

let registered = false

export function registerBuiltins(): void {
  if (registered) return
  registered = true
  Creator.register(Group)
  Creator.register(Box)
  Creator.register(Rect)
  Creator.register(Ellipse)
  Creator.register(Line)
  Creator.register(Text)
  Creator.register(Img)
  Creator.register(VectorPath)
}

bindBuiltinsInitializer(registerBuiltins)
registerBuiltins()

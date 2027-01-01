import { bindBuiltinsInitializer, Creator } from '../utils/Creator'
import { Box } from './Box'
import { Ellipse } from './Ellipse'
import { Group } from './Group'
import { Img } from './Img'
import { Line } from './Line'
import { Rect } from './rect'
import { Text } from './Text'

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
}

bindBuiltinsInitializer(registerBuiltins)
registerBuiltins()

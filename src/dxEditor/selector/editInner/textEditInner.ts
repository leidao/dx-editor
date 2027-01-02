import { alignRatio, baselineRatio, OrbitEvent, Text } from '@dx/canvas'
import { EditorEvent } from '@/dxEditor/event'
import EditTool from '../editTool/editTool'

/** Hold the actual node until teardown, even if a command has changed selection. */
export default class TextEditInner extends EditTool {
  public get tag() { return 'TextEditInner' }
  private editDom?: HTMLDivElement
  private text?: Text
  private original = ''
  private wasVisible = true

  openInnerEditor(text: Text) {
    this.text = text
    this.original = text.getText()
    this.wasVisible = text.visible
    text.visible = false
    const div = this.editDom = document.createElement('div')
    div.contentEditable = 'plaintext-only'
    div.setAttribute('role', 'textbox')
    div.setAttribute('aria-label', '编辑图形文字')
    div.setAttribute('aria-multiline', 'true')
    div.spellcheck = false
    div.textContent = this.original
    Object.assign(div.style, {
      position: 'absolute', top: 0, left: 0, transformOrigin: '0 0', boxSizing: 'border-box',
      lineHeight: '1', whiteSpace: 'pre', userSelect: 'text', minWidth: '10px',
      outline: '1px solid #448ef4', background: '#eaf4ff30', cursor: 'text'
    })
    this.editor.domElement.appendChild(div)
    this.editor.orbitControler.addEventListener(OrbitEvent.CHANGE, this.onUpdate)
    div.addEventListener('input', this.onInput)
    div.addEventListener('keydown', this.onKeyDown)
    div.addEventListener('pointerdown', this.stop)
    this.onUpdate()
    div.focus({ preventScroll: true })
    window.getSelection()?.selectAllChildren(div)
    this.editor.tree.render()
  }

  private stop = (event: Event) => event.stopPropagation()

  private onInput = () => {
    if (!this.text || !this.editDom) return
    this.text.setText(this.editDom.innerText.replace(/\r\n?/g, '\n'))
    this.onUpdate()
    this.editor.tree.render()
  }

  private onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation()
    if (event.isComposing) return
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault()
      this.editor.dispatchEvent(EditorEvent.SAVE, new EditorEvent('save'))
      return
    }
    const cancel = event.key === 'Escape'
    if (cancel || event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      this.editor.selector.closeInnerEditor(cancel)
    }
  }

  private onUpdate = () => {
    const text = this.text
    if (!text || !this.editDom) return
    const { fillStyle, fontSize, fontStyle, fontWeight, textAlign, fontFamily, textBaseline } = text._style
    const [a, b, , c, d, , tx, ty] = text.pvmMatrix.elements
    const size = text.size
    const width = Math.max(10, size.x + 4)
    const height = Math.max(fontSize || 12, size.y)
    const x = width * alignRatio[textAlign]
    const y = height * baselineRatio[textBaseline]
    Object.assign(this.editDom.style, {
      fontFamily, fontSize: (fontSize || 12) + 'px', color: String(fillStyle || '#183452'),
      fontStyle, fontWeight, textAlign, width: width + 'px', height: height + 'px',
      transform: 'matrix(' + [a, b, c, d, tx + x * a + y * c, ty + x * b + y * d].join(',') + ')'
    })
  }

  closeInnerEditor(cancel = false): { uuid: string; nextText: string; changed: boolean } | null {
    const { text, editDom } = this
    if (!text || !editDom) return null
    const draftText = editDom.innerText.replace(/\r\n?/g, '\n')
    const nextText = cancel ? this.original : draftText
    const changed = !cancel && nextText !== this.original
    // 先将画布节点复位回进入内联编辑前的原值与可见态，实际文档修改统一由命令层派发 SceneSync 更新
    text.setText(this.original)
    text.visible = this.wasVisible
    this.editor.orbitControler.removeEventListener(OrbitEvent.CHANGE, this.onUpdate)
    editDom.removeEventListener('input', this.onInput)
    editDom.removeEventListener('keydown', this.onKeyDown)
    editDom.removeEventListener('pointerdown', this.stop)
    editDom.remove()
    this.editDom = undefined
    this.text = undefined
    this.editor.tree.render()
    return { uuid: text.uuid, nextText, changed }
  }
}

/*
 * @Description:
 * @Author: ldx
 * @Date: 2023-12-21 15:26:11
 * @LastEditors: ldx
 * @LastEditTime: 2024-10-30 09:23:02
 */
import { useContext, useEffect } from 'react'
import EditorContext from '@/dxEditor/context'
import './index.scss'


const Bottom = () => {
  const editor = useContext(EditorContext)


  useEffect(() => {
    if (!editor) return

    
    

    return () => {
      // editor.app.editor.off(EditorEvent.SELECT, change)
      
    }

  }, [editor])


  return (
    <div className="dx-bottom">
      
    </div>
  )
}
export default Bottom

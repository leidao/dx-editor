/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-09-04 14:26:55
 * @LastEditors: ldx
 * @LastEditTime: 2024-09-05 09:57:59
 */
import { Popover } from 'antd'
import CustomColor from './customColor'
import tinycolor from 'tinycolor2'
import SwitchHeader from './switchHeader'
import UploadImage from './upload'
interface Props {
  option: {
    color: string
    type: string
    url: string
    bgUrl: string
    mode: string
  }
  onChange: (v: any) => void
  onSwitchChange: (v: any) => void
  onUpload: (v: any) => void
  onImageModeChange: (v: any) => void
  onOpenChange: (v: any) => void
}

// const 

const ColorPicker: React.FC<Props> = ({ option, onChange, onSwitchChange, onUpload, onImageModeChange, onOpenChange }) => {
  return <Popover
    overlayClassName='custom_color_picker'
    placement="left"
    trigger='click'
    arrow={false}
    onOpenChange={onOpenChange}
    content={
      <div className='custom_color_picker'>
        <SwitchHeader type={option.type} onChange={onSwitchChange} />
        {option.type === 'image' ?
          <UploadImage url={option.url} bgUrl={option.bgUrl} mode={option.mode} onUpload={onUpload} onImageModeChange={onImageModeChange} /> :
          <CustomColor color={option.color} onChange={onChange} />}
      </div>
    }>
    <div className="dx-color-trigger">
      {
        option.url ?
          <img src={option.url} className="dx-color-trigger-fill" /> :
          <div className="dx-color-trigger-fill" style={{ background: tinycolor(option.color||'transparent') }}></div>
      }
    </div>
  </Popover>
}

export default ColorPicker


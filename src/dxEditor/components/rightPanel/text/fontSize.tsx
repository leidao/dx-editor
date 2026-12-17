/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-09-02 14:28:40
 * @LastEditors: ldx
 * @LastEditTime: 2024-10-12 09:56:50
 */
import { Dropdown } from "antd";
import { MAX_DRAWING_NUMBER } from '@/monitor/model'
import NumberInput from "../components/numberInput"
import { CheckOutlined, DownOutlined } from '@ant-design/icons';
const fontSizeList = [12, 13, 14, 16, 18, 20, 28, 36, 48, 72]

interface Props {
  value?: number
  onChange: (value: number) => void
}
const FontSize: React.FC<Props> = ({ value, onChange }) => {
  const items = fontSizeList.map(size => ({
    label: (
      <div className='flex justify-between items-center text-12px w-140px'>
        <div className="w-16px h-16px">
          {value === size && <CheckOutlined />}
        </div>
        <span className="mr-20px">{size}</span>
      </div>
    ),
    key: size,
    onClick: () => { if (size !== value) onChange(size) }
  }))

  const dropdown = (
    <Dropdown overlayStyle={{ height: '240px' }} trigger={['click']} menu={{ items }} placement='bottomRight' >
      <DownOutlined className='w-22px h-22px flex items-center justify-center' />
    </Dropdown>
  );

  return <NumberInput
    aria-label="字体大小" min={1} max={MAX_DRAWING_NUMBER}
    className='w-180px h-24px'
    size='small'
    addonAfter={dropdown}
    value={value}
    placeholder='混合'
    onChange={onChange}
  />
}

export default FontSize

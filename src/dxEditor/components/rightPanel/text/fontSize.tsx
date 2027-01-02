/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-09-02 14:28:40
 * @LastEditors: ldx
 * @LastEditTime: 2024-10-12 09:56:50
 */
import { Dropdown } from "antd";
import { MAX_DRAWING_NUMBER } from '@/monitor/model'
import NumberInput from "@/shared/components/numberInput"
import { CheckOutlined, DownOutlined } from '@ant-design/icons';
const fontSizeList = [12, 13, 14, 16, 18, 20, 28, 36, 48, 72]

interface Props {
  value?: number
  resetKey?: string
  onChange: (value: number) => void
}
const FontSize: React.FC<Props> = ({ value, resetKey, onChange }) => {
  const items = fontSizeList.map(size => ({
    label: (
      <div className="dx-fontsize-option">
        <div className="dx-fontsize-check">
          {value === size && <CheckOutlined />}
        </div>
        <span className="dx-fontsize-value">{size}</span>
      </div>
    ),
    key: size,
    onClick: () => { if (size !== value) onChange(size) }
  }))

  const dropdown = (
    <Dropdown overlayClassName="dx-fontsize-dropdown" trigger={['click']} menu={{ items }} placement='bottomRight' >
      <DownOutlined className="dx-fontsize-trigger" />
    </Dropdown>
  );

  return <NumberInput
    aria-label="字体大小" min={1} max={MAX_DRAWING_NUMBER}
    resetKey={resetKey}
    className="dx-prop-control"
    size='small'
    addonAfter={dropdown}
    value={value}
    placeholder='混合'
    onChange={onChange}
  />
}

export default FontSize

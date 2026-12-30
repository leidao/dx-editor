/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-09-02 14:31:59
 * @LastEditors: ldx
 * @LastEditTime: 2024-09-05 09:53:28
 */
import './index.scss'
import React from 'react';

import {
  Hue,
  Alpha,
  Saturation
} from 'react-color/lib/components/common/';
// @ts-expect-error react-color does not publish types for its internal components.
import ChromeFields from 'react-color/lib/components/chrome/ChromeFields'
// @ts-expect-error react-color does not publish types for its internal components.
import Swatch from 'react-color/lib/components/common/Swatch'
// @ts-expect-error react-color does not publish types for its internal helpers.
import * as color from 'react-color/lib/helpers/color'
import { CustomPicker } from 'react-color';

const HuePointer = () => {
  return <div className="dx-color-hue-pointer" />
}
const AlphaPointer = () => {
  return <div className="dx-color-alpha-pointer" />
}

const colors = ['#D9E3F0', '#F47373', '#697689', '#37D67A', '#2CCCE4', '#555555','#000000', '#dce775', '#ff8a65']
const  Color  = (props:any={}) =>{
    const handleChange = (data:any, e:any) => {
      if (data.hex) {
        color.isValidHex(data.hex) && props.onChange({
          hex: data.hex,
          source: 'hex',
        }, e)
      } else {
        props.onChange(data, e)
      }
    }
    return (
      <div>
        <div className="dx-color-picker-top">
          <div className="dx-color-saturation-wrap">
            <Saturation {...props} disableAlpha={false} />
          </div>
          <div className="dx-color-hue-wrap">
            <Hue {...props} direction='vertical' pointer={HuePointer} />
          </div>
        </div>
        <div className="dx-color-alpha-wrap">
          <Alpha pointer={AlphaPointer} {...props} />
        </div>
        <div className="dx-color-fields-wrap">
          <ChromeFields {...props} view='hex' />
        </div>
        <div className="colors_grid">
        { colors.map(color => (
            <div key={color} className="dx-color-swatch-cell">
              <Swatch
                color={ color }
                hex={ color }
                onClick={ handleChange }
                focusStyle={{
                  boxShadow: `0 0 4px ${ color }`,
                }}
              />
            </div>
          )) }
        </div>
      </div>
    );

}
// const Color = (props:any)=>{
//   return <SketchPicker {...props}/>
// }

export default CustomPicker(Color);

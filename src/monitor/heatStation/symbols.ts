/**
 * 智慧换热站 2D 与 2.5D 轴测矢量设备图元库（纯静态安全 SVG，严守 document.ts validateImage 白名单约束）。
 * 旋转叶轮与搅拌桨拆分为中心对称独立 SVG，由 DX 原生 rotate 绑定驱动 30fps 平滑旋转。
 */
function svgUri(svg: string): string {
  const cleaned = svg.replace(/<!--[\s\S]*?-->/g, '').trim().replace(/\s+/g, ' ')
  return 'data:image/svg+xml,' + encodeURIComponent(cleaned)
}

/** 2D 板式换热器主机（金属翅片 + 上下夹紧导杆 + 四路法兰接口） */
export const PLATE_HX_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 116 176" fill="none">
  <defs>
    <linearGradient id="hxb" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#155E75"/>
      <stop offset="0.5" stop-color="#22D3EE"/>
      <stop offset="1" stop-color="#0E7490"/>
    </linearGradient>
    <linearGradient id="hxp" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1E3A5F"/>
      <stop offset="0.5" stop-color="#38BDF8" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#0F2942"/>
    </linearGradient>
  </defs>
  <!-- 左右四路法兰管嘴 -->
  <rect x="2" y="28" width="18" height="14" rx="2" fill="#0E7490" stroke="#67E8F9" stroke-width="1.3"/>
  <rect x="2" y="132" width="18" height="14" rx="2" fill="#0E7490" stroke="#67E8F9" stroke-width="1.3"/>
  <rect x="96" y="28" width="18" height="14" rx="2" fill="#0E7490" stroke="#67E8F9" stroke-width="1.3"/>
  <rect x="96" y="132" width="18" height="14" rx="2" fill="#0E7490" stroke="#67E8F9" stroke-width="1.3"/>
  <!-- 固定压紧板与立柱 -->
  <rect x="16" y="6" width="12" height="164" rx="3" fill="url(#hxb)" stroke="#67E8F9" stroke-width="1.4"/>
  <rect x="88" y="6" width="12" height="164" rx="3" fill="url(#hxb)" stroke="#67E8F9" stroke-width="1.4"/>
  <rect x="12" y="16" width="92" height="6" rx="2" fill="#0891B2" stroke="#A5F3FC" stroke-width="1"/>
  <rect x="12" y="152" width="92" height="6" rx="2" fill="#0891B2" stroke="#A5F3FC" stroke-width="1"/>
  <!-- 中央波纹换热板片组 -->
  <rect x="28" y="24" width="60" height="126" fill="url(#hxp)" stroke="#38BDF8" stroke-width="1.2"/>
  <g stroke="#7DD3FC" stroke-width="1.1" stroke-opacity="0.72">
    <line x1="34" y1="25" x2="34" y2="149"/><line x1="40" y1="25" x2="40" y2="149"/>
    <line x1="46" y1="25" x2="46" y2="149"/><line x1="52" y1="25" x2="52" y2="149"/>
    <line x1="58" y1="25" x2="58" y2="149"/><line x1="64" y1="25" x2="64" y2="149"/>
    <line x1="70" y1="25" x2="70" y2="149"/><line x1="76" y1="25" x2="76" y2="149"/>
    <line x1="82" y1="25" x2="82" y2="149"/>
  </g>
  <rect x="14" y="166" width="16" height="6" rx="1.5" fill="#0E7490"/>
  <rect x="86" y="166" width="16" height="6" rx="1.5" fill="#0E7490"/>
</svg>`)

/** 2D 离心水泵蜗壳底座（静态外壳，内部叠加旋转叶轮） */
export const PUMP_HOUSING_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <defs>
    <radialGradient id="pg" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#0F2942"/>
      <stop offset="0.75" stop-color="#0E7490"/>
      <stop offset="1" stop-color="#22D3EE"/>
    </radialGradient>
  </defs>
  <path d="M14 54 L22 44 H42 L50 54 Z" fill="#0E7490" stroke="#67E8F9" stroke-width="1.3"/>
  <rect x="30" y="3" width="22" height="12" rx="2" fill="#0891B2" stroke="#67E8F9" stroke-width="1.3"/>
  <circle cx="32" cy="32" r="22" fill="url(#pg)" stroke="#67E8F9" stroke-width="2"/>
  <circle cx="32" cy="32" r="16" fill="#081A30" stroke="#38BDF8" stroke-width="1.1"/>
</svg>`)

/** 2D / 2.5D 通用中心对称六叶旋转涡轮（绑定 rotate 持续旋转） */
export const PUMP_IMPELLER = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" fill="none">
  <g stroke="#67E8F9" stroke-width="2.4" stroke-linecap="round">
    <path d="M18 18 Q22 9 18 4"/>
    <path d="M18 18 Q27 15 30 11"/>
    <path d="M18 18 Q26 24 30 25"/>
    <path d="M18 18 Q14 27 18 32"/>
    <path d="M18 18 Q9 21 6 25"/>
    <path d="M18 18 Q10 12 6 11"/>
  </g>
  <circle cx="18" cy="18" r="4.2" fill="#22D3EE" stroke="#ECFEFF" stroke-width="1.4"/>
</svg>`)

/** 2D 电动调节阀 / 电磁阀 */
export const CONTROL_VALVE_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52" fill="none">
  <rect x="15" y="4" width="22" height="14" rx="4" fill="#0E7490" stroke="#67E8F9" stroke-width="1.5"/>
  <line x1="26" y1="18" x2="26" y2="32" stroke="#A5F3FC" stroke-width="2.4"/>
  <polygon points="8,24 26,33 8,42" fill="#155E75" stroke="#67E8F9" stroke-width="1.6"/>
  <polygon points="44,24 26,33 44,42" fill="#155E75" stroke="#67E8F9" stroke-width="1.6"/>
  <circle cx="26" cy="33" r="4" fill="#22D3EE" stroke="#FFFFFF" stroke-width="1.2"/>
</svg>`)

/** 2D 压力/温度圆盘表计 */
export const DIAL_GAUGE_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 42" fill="none">
  <line x1="17" y1="29" x2="17" y2="41" stroke="#38BDF8" stroke-width="2.4"/>
  <circle cx="17" cy="15" r="13" fill="#0B223D" stroke="#38BDF8" stroke-width="2"/>
  <path d="M9 20 A 9.5 9.5 0 1 1 25 20" stroke="#67E8F9" stroke-width="1.4" stroke-linecap="round"/>
  <line x1="17" y1="15" x2="23" y2="10" stroke="#F43F5E" stroke-width="2" stroke-linecap="round"/>
  <circle cx="17" cy="15" r="2.2" fill="#E0F2FE"/>
</svg>`)

/** 2D 超声波流量热量计表头 */
export const FLOW_METER_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 58 38" fill="none">
  <rect x="11" y="2" width="36" height="16" rx="3" fill="#0F2942" stroke="#38BDF8" stroke-width="1.5"/>
  <rect x="16" y="6" width="26" height="8" rx="1.5" fill="#083344"/>
  <line x1="20" y1="10" x2="38" y2="10" stroke="#22D3EE" stroke-width="2"/>
  <rect x="4" y="20" width="50" height="14" rx="3" fill="#155E75" stroke="#67E8F9" stroke-width="1.5"/>
  <line x1="12" y1="20" x2="12" y2="34" stroke="#67E8F9" stroke-width="1.5"/>
  <line x1="46" y1="20" x2="46" y2="34" stroke="#67E8F9" stroke-width="1.5"/>
</svg>`)

/** 2D 掘金同款透明视窗搅拌缓冲储水罐外框（中间留出透明视窗承载动态波浪液位 Rect） */
export const BUFFER_TANK_FRAME_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 164 218" fill="none">
  <defs>
    <linearGradient id="tkd" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#164E63"/>
      <stop offset="0.45" stop-color="#38BDF8"/>
      <stop offset="1" stop-color="#0E7490"/>
    </linearGradient>
  </defs>
  <!-- 顶部搅拌电机与减速机 -->
  <rect x="68" y="4" width="28" height="20" rx="3" fill="#1E3A5F" stroke="#67E8F9" stroke-width="1.5"/>
  <rect x="74" y="24" width="16" height="9" fill="#0E7490" stroke="#67E8F9" stroke-width="1.2"/>
  <!-- 拱形封头与法兰颈 -->
  <path d="M20 56 Q20 33 82 33 Q144 33 144 56 Z" fill="url(#tkd)" stroke="#67E8F9" stroke-width="1.7"/>
  <rect x="14" y="55" width="136" height="9" rx="3" fill="#0891B2" stroke="#A5F3FC" stroke-width="1.3"/>
  <!-- 罐体金属立柱边框（中央透明供液位波浪层透出） -->
  <rect x="18" y="64" width="128" height="122" rx="4" stroke="#67E8F9" stroke-width="2"/>
  <!-- 搅拌主轴 -->
  <line x1="82" y1="64" x2="82" y2="152" stroke="#BAE6FD" stroke-width="2.6" stroke-opacity="0.8"/>
  <!-- 底部椭圆封头与支腿 -->
  <path d="M18 186 Q82 202 146 186 L140 196 Q82 208 24 196 Z" fill="url(#tkd)" stroke="#67E8F9" stroke-width="1.5"/>
  <path d="M32 195 L22 215 H32 L40 197 Z" fill="#0E7490" stroke="#38BDF8" stroke-width="1.2"/>
  <path d="M132 195 L142 215 H132 L124 197 Z" fill="#0E7490" stroke="#38BDF8" stroke-width="1.2"/>
</svg>`)

/** 2D 自流井封闭立式压力罐 */
export const WELL_VESSEL_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 92 138" fill="none">
  <defs>
    <linearGradient id="wvg" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#0C4A6E"/>
      <stop offset="0.45" stop-color="#0284C7"/>
      <stop offset="1" stop-color="#082F49"/>
    </linearGradient>
  </defs>
  <path d="M12 32 Q12 10 46 10 Q80 10 80 32 V108 H12 Z" fill="url(#wvg)" stroke="#38BDF8" stroke-width="1.8"/>
  <rect x="8" y="106" width="76" height="9" rx="2" fill="#0E7490" stroke="#67E8F9" stroke-width="1.3"/>
  <rect x="16" y="115" width="12" height="19" fill="#0C4A6E" stroke="#38BDF8" stroke-width="1.2"/>
  <rect x="64" y="115" width="12" height="19" fill="#0C4A6E" stroke="#38BDF8" stroke-width="1.2"/>
</svg>`)

/* ────────────────────── 2.5D 等轴测立体工艺图元 ────────────────────── */

/** 2.5D 等轴测板式换热机组立体撬块 */
export const PLATE_HX_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 156 176" fill="none">
  <defs>
    <linearGradient id="isoTop" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#67E8F9"/>
      <stop offset="1" stop-color="#0891B2"/>
    </linearGradient>
    <linearGradient id="isoLeft" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0E7490"/>
      <stop offset="1" stop-color="#083344"/>
    </linearGradient>
    <linearGradient id="isoRight" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#22D3EE"/>
      <stop offset="1" stop-color="#155E75"/>
    </linearGradient>
  </defs>
  <!-- 发光等轴测底座 -->
  <polygon points="78,124 148,148 78,172 8,148" fill="#0B2545" stroke="#38BDF8" stroke-width="1.6"/>
  <!-- 换热器三维棱柱左前壁、右前壁、顶面 -->
  <polygon points="34,42 78,60 78,150 34,132" fill="url(#isoLeft)" stroke="#67E8F9" stroke-width="1.5"/>
  <polygon points="78,60 122,42 122,132 78,150" fill="url(#isoRight)" stroke="#A5F3FC" stroke-width="1.5"/>
  <polygon points="78,24 122,42 78,60 34,42" fill="url(#isoTop)" stroke="#ECFEFF" stroke-width="1.5"/>
  <!-- 等轴测散热板片纹理 -->
  <g stroke="#BAE6FD" stroke-width="1.1" stroke-opacity="0.65">
    <line x1="45" y1="47" x2="45" y2="136"/><line x1="56" y1="51" x2="56" y2="141"/>
    <line x1="67" y1="56" x2="67" y2="145"/><line x1="89" y1="56" x2="89" y2="145"/>
    <line x1="100" y1="51" x2="100" y2="141"/><line x1="111" y1="47" x2="111" y2="136"/>
  </g>
</svg>`)

/** 2.5D 等轴测离心泵立体底座 */
export const PUMP_SKID_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 92 84" fill="none">
  <polygon points="46,42 86,58 46,76 6,58" fill="#0D2847" stroke="#38BDF8" stroke-width="1.5"/>
  <ellipse cx="46" cy="48" rx="24" ry="13" fill="#0E7490" stroke="#67E8F9" stroke-width="1.5"/>
  <path d="M22 32 V48 A24 13 0 0 0 70 48 V32" fill="#155E75" stroke="#67E8F9" stroke-width="1.5"/>
  <ellipse cx="46" cy="32" rx="24" ry="13" fill="#082F49" stroke="#A5F3FC" stroke-width="1.6"/>
</svg>`)

/** 2.5D 等轴测透明圆柱储水罐玻璃罩框（内嵌 tankIso 立体液柱） */
export const BUFFER_TANK_ISO_FRAME = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 168 236" fill="none">
  <!-- 立体八角底座光环 -->
  <ellipse cx="84" cy="210" rx="74" ry="20" fill="#0B2545" stroke="#38BDF8" stroke-width="1.6"/>
  <ellipse cx="84" cy="206" rx="58" ry="15" fill="#082F49" stroke="#67E8F9" stroke-width="1.4"/>
  <!-- 玻璃圆筒侧壁轮廓与顶盖 -->
  <path d="M26 54 V204 A58 15 0 0 0 142 204 V54" stroke="#67E8F9" stroke-width="2" stroke-opacity="0.85"/>
  <ellipse cx="84" cy="54" rx="58" ry="15" fill="#155E75" fill-opacity="0.72" stroke="#A5F3FC" stroke-width="1.8"/>
  <!-- 顶部立体搅拌电机与中轴 -->
  <line x1="84" y1="36" x2="84" y2="178" stroke="#BAE6FD" stroke-width="2.6" stroke-opacity="0.75"/>
  <rect x="70" y="10" width="28" height="22" rx="4" fill="#0E7490" stroke="#A5F3FC" stroke-width="1.5"/>
  <ellipse cx="84" cy="10" rx="14" ry="4.5" fill="#22D3EE" stroke="#ECFEFF" stroke-width="1.2"/>
</svg>`)

/** 2.5D 等轴测阀门立体图元 */
export const VALVE_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 58" fill="none">
  <ellipse cx="28" cy="44" rx="20" ry="8" fill="#0E7490" stroke="#67E8F9" stroke-width="1.4"/>
  <rect x="24" y="18" width="8" height="24" fill="#22D3EE"/>
  <ellipse cx="28" cy="16" rx="16" ry="6.5" fill="#155E75" stroke="#ECFEFF" stroke-width="1.8"/>
  <circle cx="28" cy="16" r="3.5" fill="#67E8F9"/>
</svg>`)

/**
 * 智慧换热站 2D 与 2.5D 等轴测精密工业矢量图元库（纯静态安全 SVG，严守 document.ts validateImage 白名单约束）。
 * - 严格遵循 ISA-101 高性能 HMI 低饱和冷钢蓝基调 + 左上 45° 统一主光源三面明度阶梯（Top L+12%, Left L, Right L-14%）；
 * - 所有阴影与环境光遮蔽（Contact AO）均采用预烘焙多层矢量几何，零运行时高斯模糊开销；
 * - 旋转叶轮与搅拌桨拆分为中心对称独立 SVG，由 DX 原生 rotate 绑定驱动 30fps 平滑旋转。
 */
function svgUri(svg: string): string {
  const cleaned = svg.replace(/<!--[\s\S]*?-->/g, '').trim().replace(/\s+/g, ' ')
  return 'data:image/svg+xml,' + encodeURIComponent(cleaned)
}

/* ══════════════════════════ 公共大屏冠冕与 2D 环境底图 ══════════════════════════ */

/** 大屏顶部精密金属斜切冠冕横梁（1864 × 58） */
export const SCADA_HEADER_CROWN = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1864 58" fill="none">
  <defs>
    <linearGradient id="hcBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#112036"/>
      <stop offset="1" stop-color="#0A1322"/>
    </linearGradient>
    <linearGradient id="hcCenter" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#182E4D"/>
      <stop offset="1" stop-color="#0D1A2E"/>
    </linearGradient>
    <linearGradient id="hcGlow" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#38BDF8" stop-opacity="0"/>
      <stop offset="0.35" stop-color="#38BDF8" stop-opacity="0.55"/>
      <stop offset="0.5" stop-color="#E0F2FE" stop-opacity="0.95"/>
      <stop offset="0.65" stop-color="#38BDF8" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#38BDF8" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <polygon points="0,8 14,0 1850,0 1864,8 1864,50 1852,56 12,56 0,50" fill="url(#hcBg)" stroke="#1E3A5F" stroke-width="1.2"/>
  <line x1="24" y1="28" x2="620" y2="28" stroke="#1E3A5F" stroke-width="1" stroke-dasharray="3 5" stroke-opacity="0.55"/>
  <line x1="1244" y1="28" x2="1840" y2="28" stroke="#1E3A5F" stroke-width="1" stroke-dasharray="3 5" stroke-opacity="0.55"/>
  <polygon points="656,0 1208,0 1184,56 680,56" fill="url(#hcCenter)" stroke="#2E5B88" stroke-width="1.4"/>
  <polygon points="670,3 1194,3 1174,52 690,52" fill="none" stroke="#7DD3FC" stroke-opacity="0.22" stroke-width="1"/>
  <rect x="520" y="0" width="824" height="2" fill="url(#hcGlow)"/>
  <rect x="732" y="54" width="400" height="2" fill="url(#hcGlow)"/>
  <polyline points="10,16 10,6 22,6" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="1.6"/>
  <polyline points="1854,16 1854,6 1842,6" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="1.6"/>
</svg>`)

/** 2D 工艺主视区四层环境光与精密工程双级网格底板（1416 × 822） */
export const STAGE_AMBIENT_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1416 822" fill="none">
  <defs>
    <radialGradient id="amb2d" cx="0.52" cy="0.48" r="0.62">
      <stop offset="0" stop-color="#1B3F6E" stop-opacity="0.26"/>
      <stop offset="0.55" stop-color="#0D1E36" stop-opacity="0.12"/>
      <stop offset="1" stop-color="#060B13" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="0.5" y="0.5" width="1415" height="821" fill="#070D17" stroke="#1A3352" stroke-width="1.2"/>
  <rect x="1" y="1" width="1414" height="820" fill="url(#amb2d)"/>
  <g stroke="#94BBE9" stroke-opacity="0.055" stroke-width="1">
    <line x1="120" y1="0" x2="120" y2="822"/><line x1="240" y1="0" x2="240" y2="822"/>
    <line x1="360" y1="0" x2="360" y2="822"/><line x1="480" y1="0" x2="480" y2="822"/>
    <line x1="600" y1="0" x2="600" y2="822"/><line x1="720" y1="0" x2="720" y2="822"/>
    <line x1="840" y1="0" x2="840" y2="822"/><line x1="960" y1="0" x2="960" y2="822"/>
    <line x1="1080" y1="0" x2="1080" y2="822"/><line x1="1200" y1="0" x2="1200" y2="822"/>
    <line x1="1320" y1="0" x2="1320" y2="822"/>
    <line x1="0" y1="118" x2="1416" y2="118"/><line x1="0" y1="236" x2="1416" y2="236"/>
    <line x1="0" y1="354" x2="1416" y2="354"/><line x1="0" y1="472" x2="1416" y2="472"/>
    <line x1="0" y1="590" x2="1416" y2="590"/><line x1="0" y1="708" x2="1416" y2="708"/>
  </g>
  <g stroke="#94BBE9" stroke-opacity="0.16" stroke-width="1">
    <path d="M236,118 H244 M240,114 V122 M476,118 H484 M480,114 V122 M716,118 H724 M720,114 V122 M956,118 H964 M960,114 V122 M1196,118 H1204 M1200,114 V122"/>
    <path d="M236,354 H244 M240,350 V358 M476,354 H484 M480,350 V358 M716,354 H724 M720,350 V358 M956,354 H964 M960,350 V358 M1196,354 H1204 M1200,350 V358"/>
    <path d="M236,590 H244 M240,586 V594 M476,590 H484 M480,586 V594 M716,590 H724 M720,586 V594 M956,590 H964 M960,586 V594 M1196,590 H1204 M1200,586 V594"/>
  </g>
  <polyline points="1,18 1,1 18,1" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1.6"/>
  <polyline points="1415,18 1415,1 1398,1" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1.6"/>
  <polyline points="1,804 1,821 18,821" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1.6"/>
  <polyline points="1415,804 1415,821 1398,821" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1.6"/>
</svg>`)

/* ══════════════════════════ 2D 精密工业组态图元 ══════════════════════════ */

/** 2D 管道法兰连接环（横向管道用，10 × 24） */
export const PIPE_FLANGE_H = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 24" fill="none">
  <defs>
    <linearGradient id="flh" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1E293B"/>
      <stop offset="0.32" stop-color="#94A8BF"/>
      <stop offset="0.55" stop-color="#64748B"/>
      <stop offset="1" stop-color="#0F172A"/>
    </linearGradient>
  </defs>
  <rect x="1" y="1" width="3.5" height="22" rx="1" fill="url(#flh)" stroke="#CBD5E1" stroke-opacity="0.55" stroke-width="0.8"/>
  <rect x="5.5" y="1" width="3.5" height="22" rx="1" fill="url(#flh)" stroke="#CBD5E1" stroke-opacity="0.55" stroke-width="0.8"/>
  <circle cx="2.7" cy="4.5" r="1" fill="#0F172A"/><circle cx="7.2" cy="4.5" r="1" fill="#0F172A"/>
  <circle cx="2.7" cy="19.5" r="1" fill="#0F172A"/><circle cx="7.2" cy="19.5" r="1" fill="#0F172A"/>
</svg>`)

/** 2D 板式换热机组（拉丝压紧板 + 亮银夹紧长导杆 + 13 片人字波纹换热板片 + 冷热环境反射 + 双层法兰接口） */
export const PLATE_HX_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 124 184" fill="none">
  <defs>
    <linearGradient id="hxFrame" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#1E2F47"/>
      <stop offset="0.38" stop-color="#6482A6"/>
      <stop offset="0.72" stop-color="#2A4365"/>
      <stop offset="1" stop-color="#121E30"/>
    </linearGradient>
    <linearGradient id="hxRod" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#475569"/>
      <stop offset="0.4" stop-color="#E2E8F0"/>
      <stop offset="1" stop-color="#1E293B"/>
    </linearGradient>
    <linearGradient id="hxPack" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#B4532A" stop-opacity="0.28"/>
      <stop offset="0.32" stop-color="#334863" stop-opacity="0.88"/>
      <stop offset="0.68" stop-color="#2A4361" stop-opacity="0.88"/>
      <stop offset="1" stop-color="#1488AD" stop-opacity="0.32"/>
    </linearGradient>
    <linearGradient id="nozzleHot" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4A1F14"/><stop offset="0.36" stop-color="#FDBA8C"/><stop offset="1" stop-color="#5C2415"/>
    </linearGradient>
    <linearGradient id="nozzleCold" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0C2538"/><stop offset="0.36" stop-color="#93D9F8"/><stop offset="1" stop-color="#0A2236"/>
    </linearGradient>
  </defs>
  <ellipse cx="62" cy="179" rx="54" ry="4" fill="#03070E" fill-opacity="0.72"/>
  <rect x="2" y="27" width="18" height="16" rx="1.5" fill="url(#nozzleHot)" stroke="#FDBA8C" stroke-opacity="0.55" stroke-width="1"/>
  <rect x="1" y="24" width="4.5" height="22" rx="1" fill="#7C3A21" stroke="#FDBA8C" stroke-opacity="0.65" stroke-width="0.9"/>
  <rect x="2" y="131" width="18" height="16" rx="1.5" fill="url(#nozzleHot)" stroke="#FDBA8C" stroke-opacity="0.55" stroke-width="1"/>
  <rect x="1" y="128" width="4.5" height="22" rx="1" fill="#7C3A21" stroke="#FDBA8C" stroke-opacity="0.65" stroke-width="0.9"/>
  <rect x="104" y="27" width="18" height="16" rx="1.5" fill="url(#nozzleCold)" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1"/>
  <rect x="118.5" y="24" width="4.5" height="22" rx="1" fill="#1D5B86" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="0.9"/>
  <rect x="104" y="131" width="18" height="16" rx="1.5" fill="url(#nozzleCold)" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1"/>
  <rect x="118.5" y="128" width="4.5" height="22" rx="1" fill="#1D5B86" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="0.9"/>
  <rect x="13" y="15" width="98" height="5" rx="1.5" fill="url(#hxRod)" stroke="#94A3B8" stroke-width="0.7"/>
  <rect x="13" y="155" width="98" height="5" rx="1.5" fill="url(#hxRod)" stroke="#94A3B8" stroke-width="0.7"/>
  <rect x="30" y="23" width="64" height="129" fill="#0A1220"/>
  <rect x="30" y="23" width="64" height="129" fill="url(#hxPack)" stroke="#47678C" stroke-width="1"/>
  <g stroke="#94B4D8" stroke-width="1.8" stroke-opacity="0.72">
    <line x1="35" y1="24" x2="35" y2="151"/><line x1="40" y1="24" x2="40" y2="151"/>
    <line x1="45" y1="24" x2="45" y2="151"/><line x1="50" y1="24" x2="50" y2="151"/>
    <line x1="55" y1="24" x2="55" y2="151"/><line x1="60" y1="24" x2="60" y2="151"/>
    <line x1="65" y1="24" x2="65" y2="151"/><line x1="70" y1="24" x2="70" y2="151"/>
    <line x1="75" y1="24" x2="75" y2="151"/><line x1="80" y1="24" x2="80" y2="151"/>
    <line x1="85" y1="24" x2="85" y2="151"/><line x1="90" y1="24" x2="90" y2="151"/>
  </g>
  <g stroke="#CBD5E1" stroke-opacity="0.22" stroke-width="1">
    <polyline points="33,52 62,44 91,52"/><polyline points="33,76 62,68 91,76"/>
    <polyline points="33,100 62,92 91,100"/><polyline points="33,124 62,116 91,124"/>
  </g>
  <rect x="17" y="7" width="13" height="164" rx="2.5" fill="url(#hxFrame)" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="1.2"/>
  <line x1="19" y1="9" x2="19" y2="169" stroke="#E0F2FE" stroke-opacity="0.38" stroke-width="1"/>
  <rect x="94" y="7" width="13" height="164" rx="2.5" fill="url(#hxFrame)" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="1.2"/>
  <line x1="96" y1="9" x2="96" y2="169" stroke="#E0F2FE" stroke-opacity="0.32" stroke-width="1"/>
  <rect x="13" y="170" width="21" height="7" rx="1.5" fill="#1E2F47" stroke="#6482A6" stroke-width="1"/>
  <rect x="90" y="170" width="21" height="7" rx="1.5" fill="#1E2F47" stroke="#6482A6" stroke-width="1"/>
</svg>`)

/** 2D 卧式电机离心水泵撬装组（偏心径向渐变蜗壳 + 深腔视窗 + 联轴器 + 散热筋电机 + 钢底座，98 × 68，蜗壳中心 [32, 34]） */
export const PUMP_HOUSING_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 98 68" fill="none">
  <defs>
    <radialGradient id="vol2d" cx="0.36" cy="0.34" r="0.65">
      <stop offset="0" stop-color="#5B89B5"/>
      <stop offset="0.52" stop-color="#1D4D73"/>
      <stop offset="1" stop-color="#0B2036"/>
    </radialGradient>
    <linearGradient id="mot2d" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#162A42"/>
      <stop offset="0.34" stop-color="#56789E"/>
      <stop offset="0.68" stop-color="#1E3856"/>
      <stop offset="1" stop-color="#0B1626"/>
    </linearGradient>
  </defs>
  <ellipse cx="50" cy="64" rx="44" ry="3.2" fill="#03070E" fill-opacity="0.72"/>
  <rect x="10" y="57" width="80" height="6" rx="1.5" fill="#1D2D44" stroke="#527196" stroke-width="1"/>
  <rect x="24" y="2" width="18" height="12" rx="1.5" fill="#1D4D73" stroke="#7DD3FC" stroke-opacity="0.6" stroke-width="1.1"/>
  <rect x="21" y="1" width="24" height="4" rx="1" fill="#3B668F" stroke="#BAE6FD" stroke-opacity="0.6" stroke-width="0.8"/>
  <rect x="52" y="26" width="8" height="16" rx="1" fill="#283B54" stroke="#6482A6" stroke-width="0.9"/>
  <rect x="59" y="18" width="31" height="32" rx="4" fill="url(#mot2d)" stroke="#6488B0" stroke-width="1.2"/>
  <path d="M90 20 Q96 22 96 34 Q96 46 90 48 Z" fill="#162940" stroke="#527196" stroke-width="1"/>
  <rect x="67" y="12" width="13" height="6" rx="1.2" fill="#223A59" stroke="#7DD3FC" stroke-opacity="0.5" stroke-width="0.9"/>
  <g stroke="#0A1424" stroke-width="1.4" stroke-opacity="0.75">
    <line x1="62" y1="23" x2="87" y2="23"/><line x1="62" y1="28" x2="87" y2="28"/>
    <line x1="62" y1="34" x2="87" y2="34"/><line x1="62" y1="40" x2="87" y2="40"/>
    <line x1="62" y1="45" x2="87" y2="45"/>
  </g>
  <path d="M18 57 L24 47 H40 L46 57 Z" fill="#1B3A5C" stroke="#6488B0" stroke-width="1"/>
  <circle cx="32" cy="34" r="22" fill="url(#vol2d)" stroke="#7DD3FC" stroke-opacity="0.72" stroke-width="1.5"/>
  <circle cx="32" cy="34" r="16.2" fill="#06101D" stroke="#38BDF8" stroke-opacity="0.55" stroke-width="1.1"/>
</svg>`)

/** 2D / 2.5D 通用中心对称六片后弯弧形叶轮（绑定 rotate 平滑旋转） */
export const PUMP_IMPELLER = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" fill="none">
  <circle cx="18" cy="18" r="13.5" stroke="#38BDF8" stroke-opacity="0.28" stroke-width="1"/>
  <g stroke="#7DD3FC" stroke-width="2.2" stroke-linecap="round">
    <path d="M18 18 C21 13 21 8 17 4.5"/>
    <path d="M18 18 C23.8 17.8 28.2 15.2 29.8 11.2"/>
    <path d="M18 18 C21 23 25 25.5 29.5 24.8"/>
    <path d="M18 18 C15 23 15 28 19 31.5"/>
    <path d="M18 18 C12.2 18.2 7.8 20.8 6.2 24.8"/>
    <path d="M18 18 C15 13 11 10.5 6.5 11.2"/>
  </g>
  <circle cx="18" cy="18" r="4.2" fill="#1E4976" stroke="#E0F2FE" stroke-width="1.4"/>
  <circle cx="18" cy="18" r="1.5" fill="#BAE6FD"/>
</svg>`)

/** 2D 电动调节阀（双法兰球形阀腔 + 阀杆 + 方形智能电动执行器机头 + 状态指示灯） */
export const CONTROL_VALVE_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" fill="none">
  <defs>
    <linearGradient id="act2d" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#1A314D"/><stop offset="0.4" stop-color="#3B6896"/><stop offset="1" stop-color="#13243B"/>
    </linearGradient>
    <radialGradient id="vb2d" cx="0.38" cy="0.36" r="0.6">
      <stop offset="0" stop-color="#7BA4CC"/><stop offset="0.6" stop-color="#244B70"/><stop offset="1" stop-color="#0E2036"/>
    </radialGradient>
  </defs>
  <rect x="13" y="2" width="30" height="17" rx="3" fill="url(#act2d)" stroke="#7DD3FC" stroke-opacity="0.72" stroke-width="1.3"/>
  <rect x="17" y="6" width="15" height="4.5" rx="1.2" fill="#071220" stroke="#38BDF8" stroke-opacity="0.45" stroke-width="0.8"/>
  <rect x="18" y="7" width="10" height="2.5" rx="0.8" fill="#38BDF8"/>
  <circle cx="37.5" cy="8.2" r="2.2" fill="#10B981"/>
  <rect x="25" y="19" width="6" height="12" fill="#94A3B8"/>
  <rect x="3" y="26" width="4.5" height="20" rx="1" fill="#335378" stroke="#93C5FD" stroke-opacity="0.6" stroke-width="0.9"/>
  <rect x="48.5" y="26" width="4.5" height="20" rx="1" fill="#335378" stroke="#93C5FD" stroke-opacity="0.6" stroke-width="0.9"/>
  <polygon points="7.5,28 22,33 22,39 7.5,44" fill="#1D3E61" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="1.1"/>
  <polygon points="48.5,28 34,33 34,39 48.5,44" fill="#1D3E61" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="1.1"/>
  <circle cx="28" cy="36" r="8.5" fill="url(#vb2d)" stroke="#BAE6FD" stroke-opacity="0.75" stroke-width="1.3"/>
</svg>`)

/** 2D Y型管道除污器/过滤器（54 × 48） */
export const DIRT_STRAINER_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 54 48" fill="none">
  <defs>
    <linearGradient id="st2d" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1E3856"/><stop offset="0.4" stop-color="#5B82AB"/><stop offset="1" stop-color="#0F2036"/>
    </linearGradient>
  </defs>
  <rect x="2" y="10" width="4.5" height="20" rx="1" fill="#335378" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="0.9"/>
  <rect x="47.5" y="10" width="4.5" height="20" rx="1" fill="#335378" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="0.9"/>
  <rect x="6.5" y="13" width="41" height="14" rx="2" fill="url(#st2d)" stroke="#7DD3FC" stroke-opacity="0.6" stroke-width="1.1"/>
  <polygon points="22,27 34,27 43,41 34,45" fill="url(#st2d)" stroke="#7DD3FC" stroke-opacity="0.6" stroke-width="1.1"/>
  <line x1="32" y1="46" x2="45" y2="40" stroke="#BAE6FD" stroke-width="2.2" stroke-linecap="round"/>
</svg>`)

/** 2D 精密不锈钢压力/温度圆盘表计 */
export const DIAL_GAUGE_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 44" fill="none">
  <rect x="15" y="29" width="4" height="13" fill="#64748B"/>
  <rect x="12" y="34" width="10" height="3.5" rx="0.8" fill="#475569"/>
  <circle cx="17" cy="15" r="13.5" fill="#1E293B" stroke="#94A3B8" stroke-width="1.6"/>
  <circle cx="17" cy="15" r="11" fill="#081220" stroke="#38BDF8" stroke-opacity="0.45" stroke-width="0.9"/>
  <path d="M9.5 20.5 A 9 9 0 1 1 24.5 20.5" stroke="#7DD3FC" stroke-opacity="0.72" stroke-width="1.3" stroke-linecap="round"/>
  <line x1="17" y1="15" x2="22.5" y2="10.2" stroke="#F59E0B" stroke-width="1.9" stroke-linecap="round"/>
  <circle cx="17" cy="15" r="2" fill="#E2E8F0"/>
</svg>`)

/** 2D 电磁流量热量计表头 */
export const FLOW_METER_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 58 40" fill="none">
  <rect x="12" y="2" width="34" height="16" rx="2.5" fill="#102036" stroke="#6488B0" stroke-width="1.3"/>
  <rect x="16" y="5.5" width="26" height="9" rx="1.2" fill="#061220" stroke="#38BDF8" stroke-opacity="0.4" stroke-width="0.8"/>
  <line x1="19" y1="10" x2="35" y2="10" stroke="#38BDF8" stroke-width="1.8"/>
  <circle cx="38.5" cy="10" r="1.4" fill="#10B981"/>
  <rect x="26" y="18" width="6" height="4" fill="#64748B"/>
  <rect x="3" y="19" width="4" height="18" rx="1" fill="#335378" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="0.9"/>
  <rect x="51" y="19" width="4" height="18" rx="1" fill="#335378" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="0.9"/>
  <rect x="7" y="21" width="44" height="14" rx="2" fill="#1B3959" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="1.2"/>
</svg>`)

/** 2D 透明视窗搅拌缓冲储水罐外框（5-stop 拉丝不锈钢封头 + 减速电机 + 铆钉内凹视窗外框，168 × 222） */
export const BUFFER_TANK_FRAME_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 168 222" fill="none">
  <defs>
    <linearGradient id="ss2d" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#172336"/>
      <stop offset="0.22" stop-color="#3E5470"/>
      <stop offset="0.42" stop-color="#8DA6C4"/>
      <stop offset="0.72" stop-color="#2C3E57"/>
      <stop offset="1" stop-color="#101928"/>
    </linearGradient>
  </defs>
  <ellipse cx="84" cy="217" rx="68" ry="4.2" fill="#03070E" fill-opacity="0.78"/>
  <rect x="70" y="3" width="28" height="20" rx="3" fill="#1E3654" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="1.2"/>
  <g stroke="#0A1424" stroke-width="1.2">
    <line x1="74" y1="7" x2="94" y2="7"/><line x1="74" y1="11" x2="94" y2="11"/><line x1="74" y1="15" x2="94" y2="15"/>
  </g>
  <rect x="76" y="23" width="16" height="10" rx="1" fill="#2A4566" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="1"/>
  <rect x="34" y="27" width="16" height="7" rx="1.2" fill="#2C425E" stroke="#93C5FD" stroke-opacity="0.5" stroke-width="0.9"/>
  <path d="M18 57 Q18 33 84 33 Q150 33 150 57 Z" fill="url(#ss2d)" stroke="#93C5FD" stroke-opacity="0.62" stroke-width="1.3"/>
  <rect x="13" y="56" width="142" height="8" rx="2" fill="url(#ss2d)" stroke="#BAE6FD" stroke-opacity="0.55" stroke-width="1.1"/>
  <rect x="16" y="64" width="6" height="122" fill="url(#ss2d)"/>
  <rect x="146" y="64" width="6" height="122" fill="url(#ss2d)"/>
  <rect x="20" y="64" width="128" height="122" rx="3" stroke="#7DD3FC" stroke-opacity="0.72" stroke-width="1.6"/>
  <rect x="22" y="66" width="124" height="118" rx="2" stroke="#060D18" stroke-width="1.2"/>
  <line x1="84" y1="64" x2="84" y2="154" stroke="#CBD5E1" stroke-width="2.4" stroke-opacity="0.82"/>
  <path d="M16 186 Q84 202 152 186 L146 197 Q84 210 22 197 Z" fill="url(#ss2d)" stroke="#93C5FD" stroke-opacity="0.6" stroke-width="1.3"/>
  <path d="M32 196 L22 217 H33 L41 198 Z" fill="#1E314A" stroke="#6482A6" stroke-width="1.1"/>
  <path d="M136 196 L146 217 H135 L127 198 Z" fill="#1E314A" stroke="#6482A6" stroke-width="1.1"/>
</svg>`)

/** 2D 自流井封闭立式不锈钢蓄水压力罐（94 × 140） */
export const WELL_VESSEL_2D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 94 140" fill="none">
  <defs>
    <linearGradient id="wv5" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#132238"/>
      <stop offset="0.25" stop-color="#2B4C73"/>
      <stop offset="0.44" stop-color="#6D94BF"/>
      <stop offset="0.74" stop-color="#1F3959"/>
      <stop offset="1" stop-color="#0D1829"/>
    </linearGradient>
  </defs>
  <ellipse cx="47" cy="136" rx="38" ry="3.4" fill="#03070E" fill-opacity="0.75"/>
  <rect x="38" y="4" width="18" height="6" rx="1.2" fill="#2B4C73" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="1"/>
  <path d="M12 32 Q12 10 47 10 Q82 10 82 32 V108 H12 Z" fill="url(#wv5)" stroke="#7DD3FC" stroke-opacity="0.6" stroke-width="1.3"/>
  <line x1="12" y1="34" x2="82" y2="34" stroke="#BAE6FD" stroke-opacity="0.28" stroke-width="1"/>
  <rect x="23" y="45" width="10" height="50" rx="3" fill="#071322" stroke="#38BDF8" stroke-opacity="0.5" stroke-width="1"/>
  <rect x="24.5" y="62" width="7" height="31.5" rx="2" fill="#0EA5E9" fill-opacity="0.78"/>
  <rect x="9" y="107" width="76" height="8" rx="2" fill="url(#wv5)" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="1.1"/>
  <rect x="17" y="115" width="11" height="20" fill="#1A2C45" stroke="#527196" stroke-width="1"/>
  <rect x="66" y="115" width="11" height="20" fill="#1A2C45" stroke="#527196" stroke-width="1"/>
</svg>`)

/* ══════════════════════════ 2.5D 等轴测工业沙盘与多层立体图元 ══════════════════════════ */

/**
 * 2.5D 30° 等轴测多层厚重工业地台沙盘（1416 × 822）：
 * - 地台外留干净暗空 #060B13；
 * - 双层悬浮落影 + 30px 厚三维斜切底座（顶面 #132238→#0B1526、左前壁 #0C172B 带发光刻度腰线、右前背光壁 #070E1A）；
 * - 顶面限定等轴测精密网格 + 三大工艺分区地垫 + 右前下沉式反向受光导流管沟。
 */
export const ISO_PLATFORM_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1416 822" fill="none">
  <defs>
    <linearGradient id="deckTop" x1="0.15" y1="0.08" x2="0.85" y2="0.92">
      <stop offset="0" stop-color="#162742"/>
      <stop offset="0.52" stop-color="#101D33"/>
      <stop offset="1" stop-color="#0A1322"/>
    </linearGradient>
    <linearGradient id="wallLeft" x1="0" y1="0" x2="1" y2="0.5">
      <stop offset="0" stop-color="#0F1E36"/>
      <stop offset="1" stop-color="#0A1424"/>
    </linearGradient>
    <linearGradient id="wallRight" x1="0" y1="0.5" x2="1" y2="0">
      <stop offset="0" stop-color="#08101E"/>
      <stop offset="1" stop-color="#050A14"/>
    </linearGradient>
    <radialGradient id="isoSpot" cx="0.5" cy="0.45" r="0.52">
      <stop offset="0" stop-color="#224E82" stop-opacity="0.24"/>
      <stop offset="1" stop-color="#070D18" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="0.5" y="0.5" width="1415" height="821" fill="#060B13" stroke="#182F4C" stroke-width="1.2"/>
  <rect x="1" y="1" width="1414" height="820" fill="url(#isoSpot)"/>
  <polygon points="716,58 1398,402 708,808 20,452" fill="#010308" fill-opacity="0.42"/>
  <polygon points="716,46 1388,390 708,794 30,440" fill="#02050C" fill-opacity="0.68"/>
  <polygon points="36,404 708,754 708,784 36,434" fill="url(#wallLeft)" stroke="#1E3B5E" stroke-width="1"/>
  <polygon points="708,754 1380,362 1380,392 708,784" fill="url(#wallRight)" stroke="#132742" stroke-width="1"/>
  <line x1="48" y1="421" x2="698" y2="760" stroke="#38BDF8" stroke-opacity="0.35" stroke-width="2"/>
  <line x1="718" y1="760" x2="1368" y2="381" stroke="#38BDF8" stroke-opacity="0.16" stroke-width="1.6"/>
  <polygon points="716,24 1380,362 708,754 36,404" fill="url(#deckTop)" stroke="#2A4D78" stroke-width="1.4"/>
  <polyline points="36,404 716,24 1380,362" stroke="#D2ECFF" stroke-opacity="0.24" stroke-width="1.3"/>
  <line x1="708" y1="754" x2="708" y2="784" stroke="#BAE6FD" stroke-opacity="0.28" stroke-width="1.4"/>
  <g stroke="#8FB8E8" stroke-opacity="0.075" stroke-width="1">
    <line x1="603" y1="87" x2="1267" y2="428"/><line x1="490" y1="150" x2="1154" y2="493"/>
    <line x1="376" y1="214" x2="1040" y2="558"/><line x1="263" y1="277" x2="927" y2="623"/>
    <line x1="150" y1="340" x2="814" y2="688"/>
    <line x1="827" y1="80" x2="148" y2="462"/><line x1="937" y1="137" x2="260" y2="520"/>
    <line x1="1048" y1="193" x2="372" y2="579"/><line x1="1159" y1="250" x2="484" y2="637"/>
    <line x1="1269" y1="306" x2="596" y2="695"/>
  </g>
  <polygon points="714,54 1034,218 686,418 366,250" fill="#1E3A5F" fill-opacity="0.22" stroke="#38BDF8" stroke-opacity="0.26" stroke-width="1.1" stroke-dasharray="5 4"/>
  <polygon points="1056,230 1338,374 1030,554 746,408" fill="#173657" fill-opacity="0.24" stroke="#38BDF8" stroke-opacity="0.24" stroke-width="1.1" stroke-dasharray="5 4"/>
  <polygon points="344,268 724,466 534,580 152,378" fill="#153252" fill-opacity="0.24" stroke="#7DD3FC" stroke-opacity="0.24" stroke-width="1.1" stroke-dasharray="5 4"/>
  <polygon points="734,424 1020,572 868,660 582,510" fill="#183454" fill-opacity="0.22" stroke="#60A5FA" stroke-opacity="0.24" stroke-width="1.1" stroke-dasharray="5 4"/>
  <polyline points="204,484 714,724 1286,390" stroke="#F59E0B" stroke-opacity="0.28" stroke-width="1.4" stroke-dasharray="6 5"/>
  <polyline points="222,474 714,706 1268,380" stroke="#F59E0B" stroke-opacity="0.18" stroke-width="1" stroke-dasharray="6 5"/>
  <polygon points="694,720 1318,356 1334,364 710,728" fill="#050912"/>
  <polygon points="694,720 1318,356 1318,361 694,725" fill="#1A2E4C" fill-opacity="0.72"/>
  <polyline points="1,18 1,1 18,1" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1.6"/>
  <polyline points="1415,18 1415,1 1398,1" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1.6"/>
  <polyline points="1,804 1,821 18,821" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1.6"/>
  <polyline points="1415,804 1415,821 1398,821" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1.6"/>
</svg>`)

/**
 * 2.5D 板式换热机组三维撬块（176 × 196）：
 * - 定向落影 + 紧贴 AO 接触暗缝 + 立体槽钢撬装底座（地脚螺栓）；
 * - 前后压紧厚板严格遵循三面明度比 + 中间 10 片等轴测百叶换热板片 + 上下亮银夹紧螺杆 + 4 路 30° 立体法兰接管 + 顶部压力表架。
 */
export const PLATE_HX_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 176 196" fill="none">
  <defs>
    <linearGradient id="hx25Top" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#5B82AB"/><stop offset="1" stop-color="#355375"/>
    </linearGradient>
    <linearGradient id="hx25Left" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2B486B"/><stop offset="1" stop-color="#172940"/>
    </linearGradient>
    <linearGradient id="hx25Right" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1A2E47"/><stop offset="1" stop-color="#0E1A2B"/>
    </linearGradient>
  </defs>
  <polygon points="96,138 172,172 96,195 22,162" fill="#02050C" fill-opacity="0.42"/>
  <polygon points="88,132 160,164 88,191 16,158" fill="#02050B" fill-opacity="0.82"/>
  <polygon points="88,124 156,154 88,180 20,150" fill="#27364D" stroke="#5B7DA6" stroke-width="1.1"/>
  <polygon points="20,150 88,180 88,189 20,159" fill="#1B2638" stroke="#364D6E" stroke-width="1"/>
  <polygon points="88,180 156,154 156,163 88,189" fill="#111927" stroke="#253752" stroke-width="1"/>
  <circle cx="31" cy="150" r="2" fill="#94A3B8"/><circle cx="88" cy="175" r="2" fill="#94A3B8"/>
  <circle cx="145" cy="154" r="2" fill="#94A3B8"/><circle cx="88" cy="129" r="2" fill="#94A3B8"/>
  <polygon points="104,24 140,40 140,140 104,124" fill="#1E334D" stroke="#52749C" stroke-width="1"/>
  <polygon points="104,24 114,20 150,36 140,40" fill="#46688F"/>
  <polygon points="140,40 150,36 150,136 140,140" fill="#122033"/>
  <g>
    <polygon points="96,28 132,44 132,143 96,127" fill="#0B1320"/>
    <polygon points="93,30 129,46 129,145 93,129" fill="#5D7B9E" stroke="#93C5FD" stroke-opacity="0.35" stroke-width="0.8"/>
    <polygon points="87,33 123,49 123,148 87,132" fill="#0B1320"/>
    <polygon points="84,35 120,51 120,150 84,134" fill="#567496" stroke="#93C5FD" stroke-opacity="0.35" stroke-width="0.8"/>
    <polygon points="78,38 114,54 114,153 78,137" fill="#0B1320"/>
    <polygon points="75,40 111,56 111,155 75,139" fill="#5D7B9E" stroke="#93C5FD" stroke-opacity="0.35" stroke-width="0.8"/>
    <polygon points="69,43 105,59 105,158 69,142" fill="#0B1320"/>
    <polygon points="66,45 102,61 102,160 66,144" fill="#567496" stroke="#93C5FD" stroke-opacity="0.35" stroke-width="0.8"/>
    <polygon points="60,48 96,64 96,163 60,147" fill="#0B1320"/>
    <polygon points="57,50 93,66 93,165 57,149" fill="#5D7B9E" stroke="#93C5FD" stroke-opacity="0.35" stroke-width="0.8"/>
  </g>
  <line x1="66" y1="42" x2="128" y2="18" stroke="#E2E8F0" stroke-width="3.2" stroke-linecap="round"/>
  <line x1="88" y1="158" x2="146" y2="134" stroke="#94A3B8" stroke-width="2.8" stroke-linecap="round"/>
  <polygon points="44,50 82,67 82,168 44,151" fill="url(#hx25Left)" stroke="#7BA4CC" stroke-width="1.2"/>
  <polygon points="44,50 56,45 94,62 82,67" fill="url(#hx25Top)" stroke="#BAE6FD" stroke-opacity="0.7" stroke-width="1.1"/>
  <polygon points="82,67 94,62 94,163 82,168" fill="url(#hx25Right)" stroke="#3B597D" stroke-width="1.1"/>
  <line x1="82" y1="67" x2="82" y2="160" stroke="#E0F2FE" stroke-opacity="0.28" stroke-width="1.2"/>
  <g>
    <polygon points="34,74 52,66 56,76 38,84" fill="#9A4121" stroke="#FDBA8C" stroke-opacity="0.7" stroke-width="1"/>
    <ellipse cx="36" cy="79" rx="5.5" ry="8" transform="rotate(-18 36 79)" fill="#5C2312" stroke="#FDBA8C" stroke-width="1.2"/>
    <polygon points="34,126 52,118 56,128 38,136" fill="#854823" stroke="#FCD34D" stroke-opacity="0.65" stroke-width="1"/>
    <ellipse cx="36" cy="131" rx="5.5" ry="8" transform="rotate(-18 36 131)" fill="#4D2913" stroke="#FCD34D" stroke-width="1.2"/>
    <polygon points="58,85 76,77 80,87 62,95" fill="#14799E" stroke="#7DD3FC" stroke-opacity="0.75" stroke-width="1"/>
    <ellipse cx="60" cy="90" rx="5.5" ry="8" transform="rotate(-18 60 90)" fill="#0B3B54" stroke="#7DD3FC" stroke-width="1.2"/>
    <polygon points="58,137 76,129 80,139 62,147" fill="#1B5680" stroke="#93C5FD" stroke-opacity="0.7" stroke-width="1"/>
    <ellipse cx="60" cy="142" rx="5.5" ry="8" transform="rotate(-18 60 142)" fill="#0A2B45" stroke="#93C5FD" stroke-width="1.2"/>
  </g>
  <line x1="74" y1="54" x2="74" y2="38" stroke="#94A3B8" stroke-width="2"/>
  <circle cx="74" cy="33" r="6" fill="#0B192C" stroke="#93C5FD" stroke-width="1.4"/>
  <line x1="74" y1="33" x2="77.5" y2="30" stroke="#F59E0B" stroke-width="1.4"/>
</svg>`)

/**
 * 2.5D 卧式电机离心泵撬块（136 × 108，透明叶轮视窗圆心严格对准 [46, 52]）：
 * - 定向软影 + 紧贴 AO + 立体钢槽撬座 + 地脚螺栓；
 * - 右后侧卧式圆柱电机（法向渐变 + 5 条轴向散热筋 + 顶部接线盒）+ 中段联轴器护罩 + 左前盘状蜗壳泵头（带深腔视窗与垂直出口法兰）。
 */
export const PUMP_SKID_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 136 108" fill="none">
  <defs>
    <linearGradient id="pmMot" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="#6B93BD"/>
      <stop offset="0.42" stop-color="#294D73"/>
      <stop offset="1" stop-color="#0F1E33"/>
    </linearGradient>
    <radialGradient id="pmVol" cx="0.38" cy="0.35" r="0.65">
      <stop offset="0" stop-color="#6798C4"/>
      <stop offset="0.58" stop-color="#1E4B73"/>
      <stop offset="1" stop-color="#0B1E33"/>
    </radialGradient>
  </defs>
  <polygon points="74,50 134,76 70,106 10,80" fill="#02050C" fill-opacity="0.42"/>
  <polygon points="68,48 126,73 66,102 8,77" fill="#02050B" fill-opacity="0.82"/>
  <polygon points="68,43 122,67 66,94 12,70" fill="#26364D" stroke="#5B7DA6" stroke-width="1.1"/>
  <polygon points="12,70 66,94 66,101 12,77" fill="#1A2536" stroke="#354B6B" stroke-width="0.9"/>
  <polygon points="66,94 122,67 122,74 66,101" fill="#101826" stroke="#24354F" stroke-width="0.9"/>
  <path d="M68,26 L98,13 A14,20 0 0,1 110,45 L80,58 Z" fill="url(#pmMot)" stroke="#7BA4CC" stroke-width="1.1"/>
  <ellipse cx="104" cy="29" rx="10" ry="17" transform="rotate(-22 104 29)" fill="#162940" stroke="#5B82AB" stroke-width="1"/>
  <g stroke="#0A1526" stroke-width="1.3" stroke-opacity="0.78">
    <line x1="72" y1="29" x2="99" y2="17"/><line x1="75" y1="34" x2="102" y2="22"/>
    <line x1="77" y1="40" x2="104" y2="28"/><line x1="79" y1="46" x2="106" y2="34"/>
    <line x1="80" y1="52" x2="107" y2="40"/>
  </g>
  <polygon points="78,16 90,11 98,15 86,20" fill="#4B6E94" stroke="#BAE6FD" stroke-opacity="0.6" stroke-width="0.9"/>
  <polygon points="78,16 86,20 86,27 78,23" fill="#223A57"/>
  <polygon points="86,20 98,15 98,22 86,27" fill="#15263B"/>
  <path d="M56,37 L69,31 L76,49 L63,55 Z" fill="#3B5675" stroke="#7BA4CC" stroke-width="0.9"/>
  <rect x="40" y="14" width="12" height="18" fill="#1E4B73" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="1"/>
  <ellipse cx="46" cy="14" rx="9" ry="4.2" fill="#3B6C99" stroke="#BAE6FD" stroke-width="1.1"/>
  <ellipse cx="46" cy="14" rx="4.8" ry="2.1" fill="#081322"/>
  <ellipse cx="46" cy="52" rx="22" ry="24" fill="url(#pmVol)" stroke="#7DD3FC" stroke-opacity="0.78" stroke-width="1.4"/>
  <circle cx="46" cy="52" r="15.5" fill="#06101D" stroke="#38BDF8" stroke-opacity="0.62" stroke-width="1.2"/>
  <ellipse cx="23" cy="60" rx="5.5" ry="9" transform="rotate(-20 23 60)" fill="#183A5C" stroke="#93C5FD" stroke-width="1.1"/>
</svg>`)

/**
 * 2.5D 透明玻璃立体储水罐【后层基座与背壁】（184 × 252，置于 tankIso 动态液位层下方）：
 * - 含定向落影、AO 暗缝、立体八角钢支座与四支腿、不锈钢内底盘、后半透明玻璃筒壁与后侧两根金属护柱。
 */
export const BUFFER_TANK_ISO_BACK = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 184 252" fill="none">
  <ellipse cx="98" cy="222" rx="78" ry="24" fill="#02050C" fill-opacity="0.45"/>
  <ellipse cx="92" cy="218" rx="70" ry="21" fill="#02050B" fill-opacity="0.84"/>
  <path d="M36 208 L28 236 H40 L46 212 Z" fill="#1C2D45" stroke="#527196" stroke-width="1"/>
  <path d="M148 208 L156 236 H144 L138 212 Z" fill="#142236" stroke="#3B5678" stroke-width="1"/>
  <path d="M72 222 L68 244 H80 L82 224 Z" fill="#18283E" stroke="#527196" stroke-width="1"/>
  <path d="M114 222 L118 244 H106 L104 224 Z" fill="#121F30" stroke="#3B5678" stroke-width="1"/>
  <ellipse cx="92" cy="210" rx="64" ry="18" fill="#162840" stroke="#5B82AB" stroke-width="1.3"/>
  <ellipse cx="92" cy="205" rx="58" ry="15.5" fill="#1D334F" stroke="#7DD3FC" stroke-opacity="0.55" stroke-width="1.1"/>
  <path d="M34 58 V205 A58 15.5 0 0 1 150 205 V58 Z" fill="#93C5FD" fill-opacity="0.06"/>
  <line x1="54" y1="48" x2="54" y2="196" stroke="#3B597D" stroke-opacity="0.48" stroke-width="2.2"/>
  <line x1="130" y1="48" x2="130" y2="196" stroke="#3B597D" stroke-opacity="0.42" stroke-width="2.2"/>
</svg>`)

/**
 * 2.5D 透明玻璃立体储水罐【前层玻璃折射罩与顶盖电机】（184 × 252，置于 tankIso 动态液位层与旋转搅拌桨上方）：
 * - 含浸没式不锈钢搅拌主轴、前半透明玻璃壁、左前弯曲玻璃高光折射带、外缘精密液位标尺（1m~4m）、前侧护柱、立体椭圆钢封头及顶部散热电机减速机。
 */
export const BUFFER_TANK_ISO_FRONT = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 184 252" fill="none">
  <defs>
    <linearGradient id="glassGlare" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0"/>
      <stop offset="0.35" stop-color="#FFFFFF" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="domeTop" x1="0" y1="0" x2="1" y2="0.4">
      <stop offset="0" stop-color="#3E5C80"/>
      <stop offset="0.45" stop-color="#7BA2CC"/>
      <stop offset="1" stop-color="#1D324D"/>
    </linearGradient>
  </defs>
  <line x1="92" y1="46" x2="92" y2="168" stroke="#E2E8F0" stroke-width="2.4" stroke-opacity="0.72"/>
  <path d="M46 62 L64 66 V211 L46 207 Z" fill="url(#glassGlare)"/>
  <path d="M34 58 V205 A58 15.5 0 0 0 150 205 V58" stroke="#93C5FD" stroke-opacity="0.72" stroke-width="1.6"/>
  <path d="M34 205 A58 15.5 0 0 0 150 205" stroke="#BAE6FD" stroke-opacity="0.82" stroke-width="1.8"/>
  <line x1="34" y1="58" x2="34" y2="205" stroke="#E0F2FE" stroke-opacity="0.65" stroke-width="2"/>
  <line x1="150" y1="58" x2="150" y2="205" stroke="#38BDF8" stroke-opacity="0.42" stroke-width="1.8"/>
  <g stroke="#BAE6FD" stroke-opacity="0.58" stroke-width="1.1">
    <line x1="138" y1="84" x2="147" y2="82"/><line x1="141" y1="99" x2="147" y2="98"/>
    <line x1="138" y1="114" x2="147" y2="112"/><line x1="141" y1="129" x2="147" y2="128"/>
    <line x1="138" y1="144" x2="147" y2="142"/><line x1="141" y1="159" x2="147" y2="158"/>
    <line x1="138" y1="174" x2="147" y2="172"/><line x1="141" y1="189" x2="147" y2="188"/>
  </g>
  <ellipse cx="92" cy="58" rx="60" ry="16" fill="url(#domeTop)" fill-opacity="0.86" stroke="#BAE6FD" stroke-opacity="0.82" stroke-width="1.5"/>
  <ellipse cx="92" cy="55" rx="46" ry="11.5" fill="#182D47" fill-opacity="0.72" stroke="#7DD3FC" stroke-opacity="0.5" stroke-width="1"/>
  <ellipse cx="58" cy="55" rx="8" ry="3.2" fill="#2A486B" stroke="#BAE6FD" stroke-width="1"/>
  <rect x="82" y="34" width="20" height="16" rx="2" fill="#254263" stroke="#93C5FD" stroke-width="1.1"/>
  <path d="M76 12 H108 V34 H76 Z" fill="#1B3452" stroke="#7DD3FC" stroke-opacity="0.75" stroke-width="1.2"/>
  <ellipse cx="92" cy="12" rx="16" ry="5" fill="#4E759E" stroke="#E0F2FE" stroke-width="1.1"/>
  <g stroke="#0A1424" stroke-width="1.2">
    <line x1="79" y1="18" x2="105" y2="18"/><line x1="79" y1="23" x2="105" y2="23"/><line x1="79" y1="28" x2="105" y2="28"/>
  </g>
</svg>`)

/** 兼容保留单层引用别名 */
export const BUFFER_TANK_ISO_FRAME = BUFFER_TANK_ISO_FRONT

/** 2.5D 电动调节阀与三面着色智能执行器（76 × 88） */
export const VALVE_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 76 88" fill="none">
  <ellipse cx="42" cy="76" rx="26" ry="10" fill="#02050C" fill-opacity="0.45"/>
  <ellipse cx="38" cy="73" rx="22" ry="8.5" fill="#02050B" fill-opacity="0.8"/>
  <ellipse cx="22" cy="60" rx="6" ry="10" transform="rotate(-24 22 60)" fill="#1E3F63" stroke="#93C5FD" stroke-width="1.1"/>
  <ellipse cx="54" cy="46" rx="6" ry="10" transform="rotate(-24 54 46)" fill="#16304D" stroke="#7DD3FC" stroke-width="1.1"/>
  <ellipse cx="38" cy="54" rx="14" ry="12" fill="#295480" stroke="#BAE6FD" stroke-opacity="0.75" stroke-width="1.3"/>
  <rect x="35" y="31" width="6" height="18" fill="#CBD5E1"/>
  <polygon points="22,17 38,24 38,38 22,31" fill="#234266" stroke="#7DD3FC" stroke-width="1.1"/>
  <polygon points="22,17 38,10 54,17 38,24" fill="#4B749F" stroke="#E0F2FE" stroke-width="1.1"/>
  <polygon points="38,24 54,17 54,31 38,38" fill="#152840" stroke="#52749C" stroke-width="1.1"/>
  <circle cx="30" cy="27" r="2.2" fill="#10B981"/>
  <ellipse cx="58" cy="25" rx="4.5" ry="8.5" transform="rotate(18 58 25)" stroke="#BAE6FD" stroke-width="1.8"/>
</svg>`)

/** 2.5D 立式自流井不锈钢压力蓄水罐（108 × 156） */
export const WELL_VESSEL_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 156" fill="none">
  <defs>
    <linearGradient id="wv25" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#142338"/>
      <stop offset="0.28" stop-color="#2D527C"/>
      <stop offset="0.46" stop-color="#769EC7"/>
      <stop offset="0.76" stop-color="#1E3857"/>
      <stop offset="1" stop-color="#0E192B"/>
    </linearGradient>
  </defs>
  <ellipse cx="58" cy="143" rx="44" ry="12" fill="#02050C" fill-opacity="0.45"/>
  <ellipse cx="54" cy="140" rx="38" ry="10.5" fill="#02050B" fill-opacity="0.82"/>
  <rect x="24" y="122" width="8" height="20" fill="#1C2E47" stroke="#527196" stroke-width="1"/>
  <rect x="76" y="122" width="8" height="20" fill="#132033" stroke="#3B5678" stroke-width="1"/>
  <rect x="50" y="127" width="8" height="20" fill="#18283E" stroke="#527196" stroke-width="1"/>
  <path d="M18 36 V120 A36 10 0 0 0 90 120 V36 Z" fill="url(#wv25)" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="1.3"/>
  <ellipse cx="54" cy="36" rx="36" ry="11" fill="#4E77A1" stroke="#BAE6FD" stroke-opacity="0.8" stroke-width="1.3"/>
  <ellipse cx="54" cy="24" rx="12" ry="4" fill="#32567D" stroke="#BAE6FD" stroke-width="1"/>
  <rect x="34" y="54" width="9" height="48" rx="3" fill="#071322" stroke="#38BDF8" stroke-opacity="0.55" stroke-width="1"/>
  <rect x="35.5" y="70" width="6" height="30.5" rx="2" fill="#38BDF8" fill-opacity="0.82"/>
</svg>`)

/**
 * 2.5D 三联站控 PLC 与四回路变频配电柜列（154 × 134）：
 * 含定向落影、AO 暗缝、钢制底座、三联机柜立面（HMI 发光触控屏 + 4 路变频状态指示灯 + 百叶散热窗 + 顶部母线桥）。
 */
export const PLC_CABINET_BANK_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 154 134" fill="none">
  <polygon points="94,76 152,104 68,132 10,104" fill="#02050C" fill-opacity="0.45"/>
  <polygon points="88,74 144,101 64,129 8,101" fill="#02050B" fill-opacity="0.84"/>
  <polygon points="14,96 64,121 64,127 14,102" fill="#182436" stroke="#3B5578" stroke-width="0.9"/>
  <polygon points="64,121 138,85 138,91 64,127" fill="#101826" stroke="#263954" stroke-width="0.9"/>
  <polygon points="16,38 88,4 136,28 64,62" fill="#46688F" stroke="#BAE6FD" stroke-opacity="0.7" stroke-width="1.1"/>
  <polygon points="16,38 64,62 64,121 16,97" fill="#1D314A" stroke="#5B82AB" stroke-width="1.1"/>
  <polygon points="64,62 136,28 136,87 64,121" fill="#263F5F" stroke="#7BA4CC" stroke-width="1.1"/>
  <line x1="88" y1="51" x2="88" y2="110" stroke="#0B1526" stroke-width="1.4"/>
  <line x1="112" y1="39" x2="112" y2="98" stroke="#0B1526" stroke-width="1.4"/>
  <polygon points="69,68 83,61 83,76 69,83" fill="#071526" stroke="#38BDF8" stroke-width="1"/>
  <polyline points="71,78 75,72 79,74 82,67" stroke="#38BDF8" stroke-width="1.2"/>
  <circle cx="95" cy="58" r="1.8" fill="#10B981"/><circle cx="102" cy="55" r="1.8" fill="#10B981"/>
  <circle cx="119" cy="47" r="1.8" fill="#10B981"/><circle cx="126" cy="44" r="1.8" fill="#38BDF8"/>
  <g stroke="#0D192B" stroke-width="1.2">
    <line x1="70" y1="98" x2="83" y2="92"/><line x1="70" y1="103" x2="83" y2="97"/>
    <line x1="93" y1="87" x2="106" y2="81"/><line x1="93" y1="92" x2="106" y2="86"/>
    <line x1="117" y1="76" x2="130" y2="70"/><line x1="117" y1="81" x2="130" y2="75"/>
  </g>
</svg>`)

/**
 * 2.5D 卧式大口径承压分水器 / 集水器总成（168 × 118）：
 * 含双鞍式钢支座、5-stop 立体圆柱卧式承压缸体、前后椭圆封头、顶部 4 路垂直法兰分配支管及安全压力表。
 */
export const HEADER_MANIFOLD_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 168 118" fill="none">
  <defs>
    <linearGradient id="mfCyl" x1="0.2" y1="0" x2="0.6" y2="1">
      <stop offset="0" stop-color="#7BA4CC"/>
      <stop offset="0.35" stop-color="#355B85"/>
      <stop offset="0.75" stop-color="#1A324F"/>
      <stop offset="1" stop-color="#0D1A2B"/>
    </linearGradient>
  </defs>
  <polygon points="104,48 164,78 72,116 12,86" fill="#02050C" fill-opacity="0.45"/>
  <polygon points="98,46 156,74 68,112 10,84" fill="#02050B" fill-opacity="0.82"/>
  <polygon points="36,78 52,71 58,96 42,103" fill="#1E314A" stroke="#5B82AB" stroke-width="1"/>
  <polygon points="106,46 122,39 128,64 112,71" fill="#192A40" stroke="#527196" stroke-width="1"/>
  <path d="M26,64 L124,18 A16,24 0 0,1 140,54 L42,100 Z" fill="url(#mfCyl)" stroke="#7DD3FC" stroke-opacity="0.7" stroke-width="1.2"/>
  <ellipse cx="132" cy="36" rx="11" ry="20" transform="rotate(-24 132 36)" fill="#182D47" stroke="#6488B0" stroke-width="1.1"/>
  <ellipse cx="34" cy="82" rx="12" ry="20" transform="rotate(-24 34 82)" fill="#294B70" stroke="#93C5FD" stroke-width="1.2"/>
  <circle cx="34" cy="82" r="5" fill="#162A42" stroke="#BAE6FD" stroke-width="0.9"/>
  <g>
    <rect x="48" y="42" width="10" height="15" fill="#23486E" stroke="#7DD3FC" stroke-width="0.9"/>
    <ellipse cx="53" cy="42" rx="7.5" ry="3.4" fill="#3E6E9C" stroke="#BAE6FD" stroke-width="1"/>
    <rect x="72" y="31" width="10" height="15" fill="#23486E" stroke="#7DD3FC" stroke-width="0.9"/>
    <ellipse cx="77" cy="31" rx="7.5" ry="3.4" fill="#3E6E9C" stroke="#BAE6FD" stroke-width="1"/>
    <rect x="96" y="20" width="10" height="15" fill="#23486E" stroke="#7DD3FC" stroke-width="0.9"/>
    <ellipse cx="101" cy="20" rx="7.5" ry="3.4" fill="#3E6E9C" stroke="#BAE6FD" stroke-width="1"/>
    <rect x="118" y="10" width="9" height="14" fill="#23486E" stroke="#7DD3FC" stroke-width="0.9"/>
    <ellipse cx="122.5" cy="10" rx="7" ry="3.2" fill="#3E6E9C" stroke="#BAE6FD" stroke-width="1"/>
  </g>
</svg>`)

/**
 * 2.5D 全自动双柱软化水处理器与溶盐箱撬块（128 × 146）：
 * 含立体钢撬座、两根并联树脂交换蓝钢柱罐 + 顶部多路自动控制阀头 + 侧置溶盐箱。
 */
export const SOFTENER_TWINS_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 146" fill="none">
  <defs>
    <linearGradient id="resinCyl" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#0E2947"/>
      <stop offset="0.38" stop-color="#2563EB"/>
      <stop offset="0.62" stop-color="#60A5FA"/>
      <stop offset="1" stop-color="#0F2440"/>
    </linearGradient>
    <linearGradient id="brineCyl" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#27364B"/>
      <stop offset="0.45" stop-color="#94A3B8"/>
      <stop offset="1" stop-color="#1E293B"/>
    </linearGradient>
  </defs>
  <polygon points="68,94 126,120 64,145 6,118" fill="#02050C" fill-opacity="0.45"/>
  <polygon points="64,92 118,116 60,141 6,116" fill="#02050B" fill-opacity="0.82"/>
  <polygon points="64,86 114,109 60,133 10,110" fill="#25354C" stroke="#5B7DA6" stroke-width="1"/>
  <polygon points="10,110 60,133 60,139 10,116" fill="#182334"/>
  <polygon points="60,133 114,109 114,115 60,139" fill="#101826"/>
  <path d="M52 28 V104 A16 5.5 0 0 0 84 104 V28 Z" fill="url(#resinCyl)" stroke="#93C5FD" stroke-opacity="0.7" stroke-width="1.1"/>
  <ellipse cx="68" cy="28" rx="16" ry="5.5" fill="#3B82F6" stroke="#BAE6FD" stroke-width="1"/>
  <rect x="61" y="15" width="14" height="11" rx="2" fill="#1E293B" stroke="#7DD3FC" stroke-width="1"/>
  <path d="M24 38 V114 A16 5.5 0 0 0 56 114 V38 Z" fill="url(#resinCyl)" stroke="#93C5FD" stroke-opacity="0.75" stroke-width="1.1"/>
  <ellipse cx="40" cy="38" rx="16" ry="5.5" fill="#3B82F6" stroke="#BAE6FD" stroke-width="1"/>
  <rect x="33" y="25" width="14" height="11" rx="2" fill="#1E293B" stroke="#7DD3FC" stroke-width="1"/>
  <line x1="47" y1="30" x2="61" y2="21" stroke="#BAE6FD" stroke-width="2"/>
  <path d="M78 66 V114 A15 5 0 0 0 108 114 V66 Z" fill="url(#brineCyl)" stroke="#CBD5E1" stroke-opacity="0.65" stroke-width="1.1"/>
  <ellipse cx="93" cy="66" rx="15" ry="5.2" fill="#64748B" stroke="#E2E8F0" stroke-width="1"/>
</svg>`)

/**
 * 2.5D 立式旋流除污器 / 过滤器撬块（84 × 118）
 */
export const DIRT_SEPARATOR_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 84 118" fill="none">
  <defs>
    <linearGradient id="ds25" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#17283D"/><stop offset="0.4" stop-color="#6084AB"/><stop offset="1" stop-color="#101C2E"/>
    </linearGradient>
  </defs>
  <ellipse cx="46" cy="106" rx="32" ry="10" fill="#02050C" fill-opacity="0.45"/>
  <ellipse cx="42" cy="103" rx="27" ry="8.5" fill="#02050B" fill-opacity="0.82"/>
  <line x1="26" y1="86" x2="22" y2="105" stroke="#527196" stroke-width="3"/>
  <line x1="58" y1="86" x2="62" y2="105" stroke="#3B5578" stroke-width="3"/>
  <line x1="42" y1="90" x2="42" y2="108" stroke="#527196" stroke-width="3"/>
  <path d="M20 30 V82 Q42 98 64 82 V30 Z" fill="url(#ds25)" stroke="#7DD3FC" stroke-opacity="0.65" stroke-width="1.2"/>
  <ellipse cx="42" cy="30" rx="22" ry="7.5" fill="#466B94" stroke="#BAE6FD" stroke-width="1.2"/>
  <circle cx="42" cy="16" r="5" fill="#091526" stroke="#93C5FD" stroke-width="1.2"/>
  <line x1="42" y1="21" x2="42" y2="28" stroke="#94A3B8" stroke-width="2"/>
</svg>`)

/**
 * 2.5D 落地囊式定压膨胀气压罐（96 × 140）：
 * 采用工业暖红铜/暗钢双色承压罐体 + 腰部法兰箍带 + 三脚钢裙座 + 顶部气压表。
 */
export const EXPANSION_VESSEL_25D = svgUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 140" fill="none">
  <defs>
    <linearGradient id="exp25" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#3B1A12"/>
      <stop offset="0.32" stop-color="#9A4426"/>
      <stop offset="0.48" stop-color="#E08256"/>
      <stop offset="0.78" stop-color="#6E2E18"/>
      <stop offset="1" stop-color="#29110B"/>
    </linearGradient>
  </defs>
  <ellipse cx="52" cy="128" rx="38" ry="11" fill="#02050C" fill-opacity="0.46"/>
  <ellipse cx="48" cy="125" rx="33" ry="9.5" fill="#02050B" fill-opacity="0.82"/>
  <rect x="24" y="108" width="7" height="19" fill="#1E2F47" stroke="#527196" stroke-width="1"/>
  <rect x="65" y="108" width="7" height="19" fill="#142133" stroke="#3B5578" stroke-width="1"/>
  <rect x="44.5" y="112" width="7" height="19" fill="#19283D" stroke="#527196" stroke-width="1"/>
  <path d="M18 34 V104 A30 9.5 0 0 0 78 104 V34 Z" fill="url(#exp25)" stroke="#FDBA8C" stroke-opacity="0.65" stroke-width="1.2"/>
  <path d="M18 68 A30 9 0 0 0 78 68" stroke="#E2E8F0" stroke-opacity="0.55" stroke-width="2.6"/>
  <ellipse cx="48" cy="34" rx="30" ry="9.5" fill="#B55634" stroke="#FED7AA" stroke-opacity="0.78" stroke-width="1.2"/>
  <circle cx="48" cy="21" r="5" fill="#091526" stroke="#FDBA8C" stroke-width="1.2"/>
  <line x1="48" y1="26" x2="48" y2="32" stroke="#CBD5E1" stroke-width="2"/>
</svg>`)

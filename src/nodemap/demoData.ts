import type { RawGridPayload, RawMappingItem } from './types'

/**
 * 公开安全的合成区域电网极简示范数据（云江主网示范拓扑）。
 * 覆盖特高压交直流、跨江双通道、燃机、火电、抽蓄、风电、光伏、换流站、共址端点及六工况双向潮流。
 */
export function buildSyntheticGridPayload(): RawGridPayload {
  const nodes: RawMappingItem[] = [
    // 北岸（江北）核心枢纽与电源
    { elementId: '1', elementType: 'NODE', bizType: 'substation', bizName: '云北枢纽', extraInfo: { x: 460, y: 360, vl: '1000', zn: '江北', tn: '2', tv: '6000' } },
    { elementId: 'nd_d02', elementType: 'NODE', bizType: 'powerPlant', bizName: '青岚火电', extraInfo: { x: 260, y: 320, vl: '500', zn: '江北', uc: '2000', un: '2' }, bizExtraInfo: { alias: { def: ['青岚火电#1机', '青岚火电#2机'] } } },
    { elementId: 'nd_d03', elementType: 'NODE', bizType: 'converterStation', bizName: '长洲换流站', extraInfo: { x: 640, y: 660, vl: '±800', zn: '江北', tv: '8000', tn: '4' } },
    { elementId: 'nd_d04', elementType: 'NODE', bizType: 'linkPoint', bizName: 'notDarw1', extraInfo: { x: 640, y: 660, vl: '220', zn: '江北' } },
    { elementId: 'nd_d05', elementType: 'NODE', bizType: 'notDarw', bizName: 'notDarw2', extraInfo: { x: 480, y: 660, vl: '220', zn: '江北' } },
    { elementId: 'nd_d06', elementType: 'NODE', bizType: 'substation', bizName: '清澜变', extraInfo: { x: 760, y: 520, vl: '500', zn: '江北', tn: '3', tv: '3000' } },
    { elementId: 'nd_d07', elementType: 'NODE', bizType: 'powerPlant', bizName: '云泽燃机', extraInfo: { x: 940, y: 740, vl: '220', zn: '江北', uc: '900', un: '2' }, bizExtraInfo: { alias: { def: ['云泽燃机#1机', '云泽燃机#2机'] } } },
    { elementId: 'nd_d08', elementType: 'NODE', bizType: 'powerPlant', bizName: '晴川燃机', extraInfo: { x: 1180, y: 680, vl: '220', zn: '江北', uc: '840', un: '2' }, bizExtraInfo: { alias: { def: ['晴川燃机#1机', '晴川燃机#2机'] } } },
    { elementId: '9', elementType: 'NODE', bizType: 'substation', bizName: '广陵500变', extraInfo: { x: 1020, y: 560, vl: '500', zn: '江北', tn: '3', tv: '3000' } },
    { elementId: '10', elementType: 'NODE', bizType: 'substation', bizName: '海陵特高压', extraInfo: { x: 1380, y: 580, vl: '1000', zn: '江北', tn: '2', tv: '6000' } },
    { elementId: '11', elementType: 'NODE', bizType: 'converterStation', bizName: '海陵换流站', extraInfo: { x: 1430, y: 580, vl: '±800', zn: '江北', tv: '8000', tn: '4' } },
    { elementId: '12', elementType: 'NODE', bizType: 'offshoreWind', bizName: '东沙海上风电', extraInfo: { x: 1860, y: 420, vl: '220', zn: '江北', uc: '600', un: '75' }, bizExtraInfo: { alias: { def: ['东沙海风#1~75风机'] } } },
    { elementId: '13', elementType: 'NODE', bizType: 'offshoreWind', bizName: '琼港海上风电', extraInfo: { x: 1920, y: 640, vl: '220', zn: '江北', uc: '500', un: '60' } },
    { elementId: '14', elementType: 'NODE', bizType: 'solarStation', bizName: '白驹光伏', extraInfo: { x: 1620, y: 420, vl: '220', zn: '江北', uc: '240' } },
    { elementId: '15', elementType: 'NODE', bizType: 'substation', bizName: '沿海500变', extraInfo: { x: 1680, y: 580, vl: '500', zn: '江北', tn: '3', tv: '3000' } },
    { elementId: '16', elementType: 'NODE', bizType: 'powerPlant', bizName: '绿港电厂', extraInfo: { x: 1740, y: 820, vl: '500', zn: '江北', uc: '2640', un: '4' }, bizExtraInfo: { alias: { def: ['绿港电厂#1机', '绿港电厂#2机', '绿港电厂#3机', '绿港电厂#4机'] } } },
    { elementId: '17', elementType: 'NODE', bizType: 'substation', bizName: '江津北变', extraInfo: { x: 1020, y: 880, vl: '500', zn: '江北', tn: '3', tv: '3000' } },
    { elementId: '18', elementType: 'NODE', bizType: 'substation', bizName: '靖海北变', extraInfo: { x: 1380, y: 880, vl: '500', zn: '江北', tn: '3', tv: '3000' } },
    { elementId: '19', elementType: 'NODE', bizType: 'externalNode', bizName: '至澄南变', extraInfo: { x: 1020, y: 1050, vl: '500', zn: '江北' } },
    { elementId: '20', elementType: 'NODE', bizType: 'externalNode', bizName: '至吴洲特高压', extraInfo: { x: 1680, y: 1050, vl: '1000', zn: '江北' } },
    { elementId: '21', elementType: 'NODE', bizType: 'externalNode', bizName: '至朔洲外送', extraInfo: { x: 180, y: 660, vl: '±800', zn: '江北' } },

    // 南岸（江南）负荷中心与燃机群
    { elementId: '30', elementType: 'NODE', bizType: 'externalNode', bizName: '至江津北变', extraInfo: { x: 1020, y: 1210, vl: '500', zn: '江南' } },
    { elementId: '31', elementType: 'NODE', bizType: 'externalNode', bizName: '至海陵特高压', extraInfo: { x: 1680, y: 1210, vl: '1000', zn: '江南' } },
    { elementId: '32', elementType: 'NODE', bizType: 'substation', bizName: '澄南变', extraInfo: { x: 1020, y: 1420, vl: '500', zn: '江南', tn: '4', tv: '4000' } },
    { elementId: '33', elementType: 'NODE', bizType: 'powerPlant', bizName: '澄江华能燃机', extraInfo: { x: 1180, y: 1480, vl: '220', zn: '江南', uc: '1200', un: '3' }, bizExtraInfo: { alias: { def: ['澄江燃机#1机', '澄江燃机#2机', '澄江燃机#3机'] } } },
    { elementId: '34', elementType: 'NODE', bizType: 'powerPlant', bizName: '钟山燃机', extraInfo: { x: 560, y: 1460, vl: '220', zn: '江南', uc: '920', un: '2' }, bizExtraInfo: { alias: { def: ['钟山燃机#1机', '钟山燃机#2机'] } } },
    { elementId: '35', elementType: 'NODE', bizType: 'substation', bizName: '钟山500变', extraInfo: { x: 640, y: 1360, vl: '500', zn: '江南', tn: '4', tv: '4000' } },
    { elementId: '36', elementType: 'NODE', bizType: 'storageStation', bizName: '天目抽蓄', extraInfo: { x: 680, y: 1720, vl: '500', zn: '江南', uc: '1500', un: '6' }, bizExtraInfo: { alias: { def: ['天目抽蓄#1~6可逆机组'] } } },
    { elementId: '37', elementType: 'NODE', bizType: 'converterStation', bizName: '兰陵换流站', extraInfo: { x: 960, y: 1680, vl: '±500', zn: '江南', tv: '3000', tn: '2' } },
    { elementId: '38', elementType: 'NODE', bizType: 'powerPlant', bizName: '栖霞燃机', extraInfo: { x: 1120, y: 1680, vl: '220', zn: '江南', uc: '1100', un: '2' }, bizExtraInfo: { alias: { def: ['栖霞燃机#1机', '栖霞燃机#2机'] } } },
    { elementId: '39', elementType: 'NODE', bizType: 'substation', bizName: '松陵特高压', extraInfo: { x: 1680, y: 1560, vl: '1000', zn: '江南', tn: '3', tv: '9000' } },
    { elementId: '40', elementType: 'NODE', bizType: 'converterStation', bizName: '月洲换流站', extraInfo: { x: 1560, y: 1820, vl: '±800', zn: '江南', tv: '8000', tn: '4' } },
    { elementId: '41', elementType: 'NODE', bizType: 'powerPlant', bizName: '娄江燃机', extraInfo: { x: 1840, y: 1680, vl: '220', zn: '江南', uc: '960', un: '2' }, bizExtraInfo: { alias: { def: ['娄江燃机#1机', '娄江燃机#2机'] } } },
    { elementId: '42', elementType: 'NODE', bizType: 'powerPlant', bizName: '碧海火电', extraInfo: { x: 1920, y: 1460, vl: '500', zn: '江南', uc: '2000', un: '2' }, bizExtraInfo: { alias: { def: ['碧海火电#1机', '碧海火电#2机'] } } },
    { elementId: '43', elementType: 'NODE', bizType: 'switchStation', bizName: '西津开关站', extraInfo: { x: 820, y: 1520, vl: '500', zn: '江南' } },
    { elementId: '44', elementType: 'NODE', bizType: 'substation', bizName: '高新220变', extraInfo: { x: 1380, y: 1560, vl: '220', zn: '江南', tn: '3', tv: '720' } },
    { elementId: '45', elementType: 'NODE', bizType: 'substation', bizName: '园区220变', extraInfo: { x: 1520, y: 1420, vl: '220', zn: '江南', tn: '3', tv: '720' } },
    { elementId: '46', elementType: 'NODE', bizType: 'onshoreWind', bizName: '湖滨风电', extraInfo: { x: 420, y: 1680, vl: '220', zn: '江南', uc: '180' } },
    { elementId: '47', elementType: 'NODE', bizType: 'notDarw', bizName: 'notDarw_mid', extraInfo: { x: 1680, y: 880, vl: '220', zn: '江北' } }
  ]

  const edges: RawMappingItem[] = [
    // 特高压与省间直流
    { elementId: '101', elementType: 'EDGE', bizType: 'line', bizName: '云海I线/云海II线', extraInfo: { sn: 1, en: 10, vt: '1000', tp: '在运', kp: [{ x: 920, y: 360 }], td: { sp: '4280.5', ss: '3910.0', sv: '2450.2', wp: '5120.4', ws: '4680.1', wv: '3180.0' } } },
    { elementId: '102', elementType: 'EDGE', bizType: 'line', bizName: '海吴特高压I线', extraInfo: { sn: 10, en: 47, vt: '1000', tp: '在运', kp: [], td: { sp: '4610.0', ss: '4120.0', sv: '2890.0', wp: '5420.0', ws: '4980.0', wv: '3520.0' } } },
    { elementId: '103', elementType: 'EDGE', bizType: 'riverChannel', bizName: '海吴过江GIL通道', extraInfo: { sn: 47, en: 20, vt: '1013', tp: '在运', kp: [] } },
    { elementId: '104', elementType: 'EDGE', bizType: 'riverChannel', bizName: '海吴江南引接段', extraInfo: { sn: 31, en: 39, vt: '1000', tp: '在运', kp: [], td: { sp: '4610.0', ss: '4120.0', sv: '2890.0', wp: '5420.0', ws: '4980.0', wv: '3520.0' } } },
    { elementId: '105', elementType: 'EDGE', bizType: 'provincialLine', bizName: '朔洲直流', extraInfo: { sn: 4, en: 5, vt: '1011', tp: '在运', kp: [] } },
    { elementId: '106', elementType: 'EDGE', bizType: 'line', bizName: '朔洲送端联络', extraInfo: { sn: 21, en: 5, vt: '500', tp: '在运', kp: [], td: { sp: '3600', ss: '3200', sv: '2100', wp: '3800', ws: '3400', wv: '2400' } } },

    // 跨江 500kV 红色大通道
    { elementId: '107', elementType: 'EDGE', bizType: 'riverChannel', bizName: '津澄5291过江线', extraInfo: { sn: 17, en: 19, vt: '1012', tp: '在运', kp: [] } },
    { elementId: '108', elementType: 'EDGE', bizType: 'riverChannel', bizName: '津澄5292过江线', extraInfo: { sn: 30, en: 32, vt: '1012', tp: '在运', kp: [] } },

    // 500kV 主干网（含夏冬潮流换向展示）
    { elementId: '109', elementType: 'EDGE', bizType: 'line', bizName: '彭云5011线', extraInfo: { sn: 2, en: 1, vt: '500', tp: '在运', kp: [], td: { sp: '1420', ss: '1260', sv: '880', wp: '1560', ws: '1390', wv: '960' } } },
    { elementId: '110', elementType: 'EDGE', bizType: 'line', bizName: '云清5021线', extraInfo: { sn: 1, en: 6, vt: '500', tp: '在运', kp: [], td: { sp: '1180', ss: '980', sv: '640', wp: '1310', ws: '1120', wv: '780' } } },
    { elementId: '111', elementType: 'EDGE', bizType: 'line', bizName: '淮清5022线', extraInfo: { sn: 3, en: 6, vt: '500', tp: '在运', kp: [], td: { sp: '1840', ss: '1620', sv: '1120', wp: '1920', ws: '1700', wv: '1240' } } },
    { elementId: '112', elementType: 'EDGE', bizType: 'line', bizName: '清广5031线', extraInfo: { sn: 6, en: 9, vt: '500', tp: '在运', kp: [], td: { sp: '1340', ss: '1120', sv: '760', wp: '-420', ws: '-280', wv: '-160' } } },
    { elementId: '113', elementType: 'EDGE', bizType: 'line', bizName: '广海5032线', extraInfo: { sn: 9, en: 10, vt: '500', tp: '在运', kp: [], td: { sp: '-860', ss: '-640', sv: '-390', wp: '940', ws: '760', wv: '480' } } },
    { elementId: '114', elementType: 'EDGE', bizType: 'line', bizName: '海沿5041线', extraInfo: { sn: 10, en: 15, vt: '500', tp: '在运', kp: [], td: { sp: '-1520', ss: '-1340', sv: '-1180', wp: '-980', ws: '-820', wv: '-720' } } },
    { elementId: '115', elementType: 'EDGE', bizType: 'line', bizName: '绿沿5042线', extraInfo: { sn: 16, en: 15, vt: '500', tp: '在运', kp: [], td: { sp: '1960', ss: '1780', sv: '1420', wp: '2100', ws: '1880', wv: '1500' } } },
    { elementId: '116', elementType: 'EDGE', bizType: 'line', bizName: '广津5051线', extraInfo: { sn: 9, en: 17, vt: '500', tp: '在运', kp: [], td: { sp: '1640', ss: '1420', sv: '980', wp: '1520', ws: '1300', wv: '890' } } },
    { elementId: '117', elementType: 'EDGE', bizType: 'line', bizName: '海靖5052线', extraInfo: { sn: 10, en: 18, vt: '500', tp: '在运', kp: [], td: { sp: '1480', ss: '1290', sv: '860', wp: '1610', ws: '1390', wv: '940' } } },
    { elementId: '118', elementType: 'EDGE', bizType: 'line', bizName: '靖津5053线', extraInfo: { sn: 18, en: 17, vt: '500', tp: '在运', kp: [], td: { sp: '780', ss: '640', sv: '410', wp: '830', ws: '690', wv: '450' } } },
    { elementId: '119', elementType: 'EDGE', bizType: 'line', bizName: '钟西5101线', extraInfo: { sn: 35, en: 43, vt: '500', tp: '在运', kp: [], td: { sp: '-620', ss: '-480', sv: '-260', wp: '540', ws: '410', wv: '210' } } },
    { elementId: '120', elementType: 'EDGE', bizType: 'line', bizName: '西澄5102线', extraInfo: { sn: 43, en: 32, vt: '500', tp: '在运', kp: [], td: { sp: '-840', ss: '-690', sv: '-410', wp: '680', ws: '520', wv: '290' } } },
    { elementId: '121', elementType: 'EDGE', bizType: 'line', bizName: '天钟5103线(抽蓄双向)', extraInfo: { sn: 36, en: 35, vt: '500', tp: '在运', kp: [], td: { sp: '1240', ss: '420', sv: '-1180', wp: '1320', ws: '380', wv: '-1220' } } },
    { elementId: '122', elementType: 'EDGE', bizType: 'line', bizName: '兰澄5104线', extraInfo: { sn: 37, en: 32, vt: '500', tp: '在运', kp: [], td: { sp: '1460', ss: '1280', sv: '840', wp: '1580', ws: '1360', wv: '910' } } },
    { elementId: '123', elementType: 'EDGE', bizType: 'line', bizName: '姑吴5913重点通道', extraInfo: { sn: 40, en: 39, vt: '1014', tp: '在运', kp: [] } },
    { elementId: '124', elementType: 'EDGE', bizType: 'line', bizName: '碧吴5108线', extraInfo: { sn: 42, en: 39, vt: '500', tp: '在运', kp: [], td: { sp: '1540', ss: '1380', sv: '960', wp: '1620', ws: '1450', wv: '1040' } } },

    // 220kV 燃机与新能源接入线
    { elementId: '201', elementType: 'EDGE', bizType: 'line', bizName: '广燃2601线', extraInfo: { sn: 7, en: 9, vt: '220', tp: '在运', kp: [], td: { sp: '680', ss: '520', sv: '180', wp: '720', ws: '560', wv: '210' } } },
    { elementId: '202', elementType: 'EDGE', bizType: 'line', bizName: '海燃2602线', extraInfo: { sn: 8, en: 10, vt: '220', tp: '在运', kp: [], td: { sp: '640', ss: '490', sv: '150', wp: '690', ws: '510', wv: '190' } } },
    { elementId: '203', elementType: 'EDGE', bizType: 'line', bizName: '东沙海风2611线', extraInfo: { sn: 12, en: 15, vt: '220', tp: '在运', kp: [], td: { sp: '380', ss: '420', sv: '460', wp: '510', ws: '490', wv: '530' } } },
    { elementId: '204', elementType: 'EDGE', bizType: 'line', bizName: '琼港海风2612线', extraInfo: { sn: 13, en: 15, vt: '220', tp: '在运', kp: [], td: { sp: '310', ss: '350', sv: '390', wp: '440', ws: '420', wv: '460' } } },
    { elementId: '205', elementType: 'EDGE', bizType: 'line', bizName: '白驹光2615线', extraInfo: { sn: 14, en: 15, vt: '220', tp: '在运', kp: [], td: { sp: '210', ss: '140', sv: '0', wp: '165', ws: '110', wv: '0' } } },
    { elementId: '206', elementType: 'EDGE', bizType: 'line', bizName: '澄燃2701线', extraInfo: { sn: 33, en: 32, vt: '220', tp: '在运', kp: [], td: { sp: '980', ss: '760', sv: '320', wp: '1040', ws: '820', wv: '360' } } },
    { elementId: '207', elementType: 'EDGE', bizType: 'line', bizName: '钟燃2702线', extraInfo: { sn: 34, en: 35, vt: '220', tp: '在运', kp: [], td: { sp: '760', ss: '580', sv: '220', wp: '810', ws: '620', wv: '260' } } },
    { elementId: '208', elementType: 'EDGE', bizType: 'line', bizName: '戚燃2703线', extraInfo: { sn: 38, en: 37, vt: '220', tp: '在运', kp: [], td: { sp: '860', ss: '670', sv: '260', wp: '910', ws: '710', wv: '290' } } },
    { elementId: '209', elementType: 'EDGE', bizType: 'line', bizName: '娄燃2705线', extraInfo: { sn: 41, en: 39, vt: '220', tp: '在运', kp: [], td: { sp: '790', ss: '610', sv: '240', wp: '840', ws: '650', wv: '270' } } },
    { elementId: '210', elementType: 'EDGE', bizType: 'line', bizName: '澄高2711线', extraInfo: { sn: 32, en: 44, vt: '220', tp: '在运', kp: [], td: { sp: '340', ss: '290', sv: '180', wp: '360', ws: '310', wv: '195' } } },
    { elementId: '211', elementType: 'EDGE', bizType: 'line', bizName: '吴高2712线', extraInfo: { sn: 39, en: 44, vt: '220', tp: '在运', kp: [], td: { sp: '410', ss: '350', sv: '220', wp: '440', ws: '375', wv: '240' } } },
    { elementId: '212', elementType: 'EDGE', bizType: 'line', bizName: '吴园2713线', extraInfo: { sn: 39, en: 45, vt: '220', tp: '在运', kp: [], td: { sp: '460', ss: '390', sv: '250', wp: '490', ws: '410', wv: '265' } } },
    { elementId: '213', elementType: 'EDGE', bizType: 'line', bizName: '澄园2714线', extraInfo: { sn: 32, en: 45, vt: '220', tp: '在运', kp: [], td: { sp: '280', ss: '240', sv: '150', wp: '300', ws: '255', wv: '165' } } },
    { elementId: '214', elementType: 'EDGE', bizType: 'line', bizName: '湖钟2721线', extraInfo: { sn: 46, en: 35, vt: '220', tp: '在运', kp: [] } }
  ]

  return {
    name: '云江省级主网示范图（合成演示数据）',
    source: 'synthetic',
    synthetic: true,
    version: 1,
    updatedAt: '2026-12-24',
    mapping: [...nodes, ...edges]
  }
}

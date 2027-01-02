/**
 * 零外部依赖的电网常用汉字拼音与首字母映射（含多音字双索引：长 chang/zhang、重 chong/zhong、单 shan/dan、六 liu/lu 等）。
 * 完整覆盖全量合成电网厂站字库与通用电力设备术语。
 */
const PINYIN_DICT: Record<string, string[]> = {
  // 电力专用与设备术语
  电: ['dian'], 厂: ['chang'], 站: ['zhan'], 变: ['bian'], 换: ['huan'], 流: ['liu'],
  开: ['kai'], 关: ['guan'], 燃: ['ran'], 机: ['ji'], 火: ['huo'], 核: ['he'],
  风: ['feng'], 光: ['guang'], 伏: ['fu'], 抽: ['chou'], 蓄: ['xu'], 储: ['chu'],
  能: ['neng'], 热: ['re'], 线: ['xian'], 路: ['lu'], 直: ['zhi'], 交: ['jiao'],
  通: ['tong'], 道: ['dao'], 过: ['guo'], 跨: ['kua'], 省: ['sheng'], 间: ['jian'],
  联: ['lian'], 络: ['luo'], 特: ['te'], 高: ['gao'], 压: ['ya'], 主: ['zhu'],
  网: ['wang'], 枢: ['shu'], 纽: ['niu'], 期: ['qi'], 源: ['yuan'], 端: ['duan'],
  点: ['dian'], 至: ['zhi'], 外: ['wai'], 送: ['song'], 牵: ['qian'], 铁: ['tie'],
  新: ['xin'], 老: ['lao'], 东: ['dong'], 西: ['xi'], 南: ['nan'], 北: ['bei'],
  中: ['zhong'], 上: ['shang'], 下: ['xia'], 左: ['zuo'], 右: ['you'], 内: ['nei'],
  一: ['yi'], 二: ['er'], 三: ['san'], 四: ['si'], 五: ['wu'], 六: ['liu', 'lu'],
  七: ['qi'], 八: ['ba'], 九: ['jiu'], 十: ['shi'], 百: ['bai'], 千: ['qian'],
  // 合成区域电网全量站名与地理字库
  青: ['qing'], 云: ['yun'], 望: ['wang'], 长: ['chang', 'zhang'], 澄: ['cheng'],
  栖: ['qi'], 白: ['bai'], 松: ['song'], 星: ['xing'], 锦: ['jin'], 玉: ['yu'],
  天: ['tian'], 翠: ['cui'], 沧: ['cang'], 紫: ['zi'], 丹: ['dan'], 银: ['yin'],
  灵: ['ling'], 晴: ['qing'], 桂: ['gui'], 凌: ['ling'], 明: ['ming'], 秋: ['qiu'],
  柳: ['liu'], 枫: ['feng'], 竹: ['zhu'], 梅: ['mei'], 鹤: ['he'], 鹿: ['lu'],
  凤: ['feng'], 碧: ['bi'], 清: ['qing'], 霜: ['shuang'], 雪: ['xue'], 月: ['yue'],
  朝: ['zhao', 'chao'], 暮: ['mu'], 瑞: ['rui'], 康: ['kang'], 和: ['he'], 景: ['jing'],
  川: ['chuan'], 泽: ['ze'], 岚: ['lan'], 洲: ['zhou'], 峰: ['feng'], 微: ['wei'],
  林: ['lin'], 溪: ['xi'], 涧: ['jian'], 屏: ['ping'], 辰: ['chen'], 沙: ['sha'],
  岸: ['an'], 岭: ['ling'], 波: ['bo'], 澜: ['lan'], 帆: ['fan'], 荷: ['he'],
  远: ['yuan'], 宏: ['hong'], 耀: ['yao'], 汇: ['hui'], 霞: ['xia'], 鹭: ['lu'],
  陵: ['ling'], 湾: ['wan'], 棠: ['tang'], 水: ['shui'], 谷: ['gu'], 原: ['yuan'],
  津: ['jin'], 渡: ['du'], 亭: ['ting'], 阁: ['ge'], 苑: ['yuan'], 坪: ['ping'],
  滩: ['tan'], 浦: ['pu'], 屿: ['yu'], 汀: ['ting'], 坊: ['fang'], 塞: ['sai'],
  堡: ['bao', 'pu'], 营: ['ying'], 坞: ['wu'], 岗: ['gang'], 坡: ['po'], 崖: ['ya'],
  泉: ['quan'], 潭: ['tan'], 池: ['chi'], 渊: ['yuan'], 澳: ['ao'], 泾: ['jing'],
  江: ['jiang'], 海: ['hai'], 湖: ['hu'], 山: ['shan'], 河: ['he'], 港: ['gang'],
  桥: ['qiao'], 城: ['cheng'], 园: ['yuan'], 区: ['qu'], 华: ['hua'], 国: ['guo'],
  泰: ['tai'], 安: ['an'], 平: ['ping'], 盛: ['sheng'], 振: ['zhen'], 龙: ['long'],
  金: ['jin'], 石: ['shi'], 春: ['chun'], 夏: ['xia'], 冬: ['dong'], 阳: ['yang'],
  重: ['chong', 'zhong'], 单: ['shan', 'dan'], 蚌: ['beng'], 钟: ['zhong'], 兰: ['lan'],
  娄: ['lou'], 琼: ['qiong'], 驹: ['ju'], 广: ['guang']
}

/** 统一罗马数字、全角斜杠与大小写，确保 "特高压Ⅰ线" 与 "特高压I线" 双向互搜 */
export function normalizeGridText(input: string): string {
  return input
    .trim()
    .replace(/Ⅲ/g, 'iii')
    .replace(/Ⅱ/g, 'ii')
    .replace(/Ⅰ/g, 'i')
    .replace(/[／、]/g, '/')
    .replace(/＃/g, '#')
    .replace(/千伏/g, 'kv')
    .toLowerCase()
}

/** 生成文本的全拼与首字母简拼索引串（支持多音字展开，限制组合爆炸） */
export function buildPinyinTokens(text: string): string[] {
  const clean = text.trim()
  if (!clean) return []
  let fullCombos: string[] = ['']
  let initialCombos: string[] = ['']

  for (const ch of clean) {
    const readings = PINYIN_DICT[ch]
    if (readings && readings.length > 0) {
      const limit = fullCombos.length > 4 ? [readings[0]] : readings
      const nextFull: string[] = []
      const nextInit: string[] = []
      for (const prefix of fullCombos) {
        for (const py of limit) nextFull.push(prefix + py)
      }
      for (const prefix of initialCombos) {
        const seenInit = new Set<string>()
        for (const py of limit) {
          const init = py[0]
          if (!seenInit.has(init)) {
            seenInit.add(init)
            nextInit.push(prefix + init)
          }
        }
      }
      fullCombos = nextFull
      initialCombos = nextInit
    } else if (/[a-zA-Z0-9#±]/.test(ch)) {
      const low = ch.toLowerCase()
      fullCombos = fullCombos.map(p => p + low)
      initialCombos = initialCombos.map(p => p + low)
    }
  }

  return [...new Set([...fullCombos, ...initialCombos].filter(s => s.length >= 2))]
}

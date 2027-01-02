import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildPinyinTokens, normalizeGridText } from '#core/text/pinyin'

describe('src/core/text/pinyin 电网文本归一化与拼音索引', () => {
  it('normalizeGridText 统一罗马数字、全角符号、千伏单位与大小写', () => {
    assert.equal(normalizeGridText('  特高压Ⅰ线／500千伏＃2  '), '特高压i线/500kv#2')
    assert.equal(normalizeGridText('Ⅱ段、Ⅲ段'), 'ii段/iii段')
  })

  it('buildPinyinTokens 生成全拼与首字母简拼并支持多音字展开', () => {
    const tokens = buildPinyinTokens('长洲变')
    assert.ok(tokens.includes('changzhoubian'))
    assert.ok(tokens.includes('zhangzhoubian'))
    assert.ok(tokens.includes('czb'))
    assert.ok(tokens.includes('zzb'))
    assert.deepEqual(buildPinyinTokens('   '), [])
  })
})

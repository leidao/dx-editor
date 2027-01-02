import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let adapterMod
let coreMod

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    resolve: {
      alias: {
        '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'),
        '@dx/canvas': path.resolve('src/dxCanvas/index.ts'),
        '@': path.resolve('src')
      }
    },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;[adapterMod, coreMod] = await Promise.all([
    server.ssrLoadModule('/src/dxEditor/customSymbol/builtinSymbols.ts'),
    server.ssrLoadModule('/src/core/symbol/catalog.ts')
  ])
})

after(async () => {
  await server?.close()
})

test('builtinSymbols 轻量适配层与改造前 62 个图元 ID、分组、名称、端口坐标、烘焙 SVG 100% 一致', () => {
  const groups = adapterMod.getBuiltinSymbolGroups()
  const all = adapterMod.listBuiltinSymbols()
  const coreGroups = coreMod.getBuiltinSymbolGroups()

  assert.equal(groups.length, 9)
  assert.equal(all.length, 62)

  const hashGroups = crypto.createHash('sha256').update(JSON.stringify(groups)).digest('hex')
  const hashAll = crypto.createHash('sha256').update(JSON.stringify(all)).digest('hex')
  assert.equal(hashGroups, '0650c233f5678ac4a23970041e2610895f2805e7ffafe0ef91957dfce047ebf9')
  assert.equal(hashAll, 'f41ce3097848d27a80a7a57b19c7fa6731d6e8228bdad12152d536f0cb50337e')

  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]
    const cg = coreGroups[gi]
    assert.equal(g.key, cg.key)
    assert.equal(g.name, cg.name)
    assert.equal(g.defaultCollapsed, cg.defaultCollapsed)
    assert.equal(g.symbols.length, cg.symbols.length)
    for (let si = 0; si < g.symbols.length; si++) {
      const sym = g.symbols[si]
      const csym = cg.symbols[si]
      assert.equal(sym.id, csym.id)
      assert.equal(sym.name, csym.name)
      assert.equal(sym.category, csym.category)
      assert.deepEqual(sym.baseSize, csym.baseSize)
      assert.deepEqual(sym.ports, csym.ports)
      assert.equal(sym.svgSrc, csym.svgSrc)
      assert.equal(adapterMod.getBuiltinSymbolById(sym.id), sym)
      assert.equal(adapterMod.isBuiltinSymbolId(sym.id), true)
      assert.equal(adapterMod.isLegacyCoreBuiltinSymbolId(sym.id), !g.defaultCollapsed)
    }
  }

  assert.deepEqual(
    adapterMod.searchBuiltinSymbols('QF').map(s => s.id),
    coreMod.searchBuiltinSymbols('QF').map(s => s.id)
  )
})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
globalThis.Image = class { src = '' }
globalThis.HTMLInputElement = class {}
globalThis.HTMLTextAreaElement = class {}

const MODS_DIR = path.resolve('src/dxEditor/components/leftPanel/metafile/imgs/mods')

const LEGACY_IDS = [
  '电流互感器', '电压互感器', '发电机', '电动机', '负荷', '出线箭头', '电缆终端', '光伏电源',
  '避雷器', '刀闸', '电池', '电抗器', '电容器', '电源',
  '断路器1', '断路器2', '断路器3', '接地', '接地刀闸',
  '两卷变', '熔断器', '三卷变', '三绕组变压器', '双绕组变压器',
]

const NEW_SYMBOL_SPECS = [
  {
    id: '光伏阵列',
    groupKey: 'new-energy',
    size: [80, 80],
    ports: [{ x: 40, y: 5 }],
  },
  {
    id: '风电机组',
    groupKey: 'new-energy',
    size: [60, 70],
    ports: [{ x: 30, y: 5 }],
  },
  {
    id: '储能变流器',
    groupKey: 'new-energy',
    size: [80, 90],
    ports: [{ x: 40, y: 5 }, { x: 40, y: 85 }],
  },
  {
    id: '储能电池簇',
    groupKey: 'new-energy',
    size: [70, 80],
    ports: [{ x: 35, y: 5 }],
  },
  {
    id: '并网逆变器',
    groupKey: 'new-energy',
    size: [80, 90],
    ports: [{ x: 40, y: 5 }, { x: 40, y: 85 }],
  },
  {
    id: '充电桩',
    groupKey: 'new-energy',
    size: [70, 80],
    ports: [{ x: 35, y: 5 }],
  },
  {
    id: '站用变',
    groupKey: 'transformer',
    size: [70, 90],
    ports: [{ x: 35, y: 5 }, { x: 35, y: 85 }],
  },
  {
    id: '消弧线圈',
    groupKey: 'power-other',
    size: [60, 90],
    ports: [{ x: 30, y: 5 }, { x: 30, y: 85 }],
  },
  {
    id: '电缆分支箱',
    groupKey: 'metering',
    size: [90, 70],
    ports: [{ x: 45, y: 5 }, { x: 20, y: 65 }, { x: 45, y: 65 }, { x: 70, y: 65 }],
  },
]

let server
let createSymbol
let imgGroups
let mods

/** Minimal XML DOM for testing real SVG files in Node without extra dependencies. */
function parseMiniSvg(xml) {
  const root = { tag: '#document', attrs: new Map(), children: [], parentElement: null }
  const stack = [root]
  const tagPattern = /<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(\/?)>/g
  let match
  while ((match = tagPattern.exec(xml)) !== null) {
    const [, closing, tag, attrText, selfClose] = match
    if (closing) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const attrs = new Map()
    const attrPattern = /([a-zA-Z0-9:_-]+)="([^"]*)"/g
    let attrMatch
    while ((attrMatch = attrPattern.exec(attrText)) !== null) {
      attrs.set(attrMatch[1], attrMatch[2])
    }
    const parent = stack[stack.length - 1]
    const node = {
      tag,
      attrs,
      children: [],
      parentElement: parent === root ? null : parent,
      getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null },
      setAttribute(name, value) { this.attrs.set(name, String(value)) },
    }
    parent.children.push(node)
    if (!selfClose) stack.push(node)
  }

  function collect(node, predicate, out) {
    for (const child of node.children) {
      if (predicate(child)) out.push(child)
      collect(child, predicate, out)
    }
  }

  return {
    root,
    querySelectorAll(selector) {
      const results = []
      if (selector === 'svg') {
        collect(root, n => n.tag === 'svg', results)
      } else if (selector.includes('ellipse')) {
        collect(root, n => n.tag === 'ellipse' && /^#4f4f4f$/i.test(n.getAttribute('fill') || ''), results)
      }
      return results
    },
  }
}

function serializeMiniSvg(doc) {
  function write(node) {
    const attrs = [...node.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('')
    if (node.children.length === 0) return `<${node.tag}${attrs}/>`
    return `<${node.tag}${attrs}>${node.children.map(write).join('')}</${node.tag}>`
  }
  return doc.root.children.map(write).join('')
}

function withSvgMocks(t, files) {
  const originalXHR = globalThis.XMLHttpRequest
  const originalParser = globalThis.DOMParser
  const originalSerializer = globalThis.XMLSerializer
  t.after(() => {
    globalThis.XMLHttpRequest = originalXHR
    globalThis.DOMParser = originalParser
    globalThis.XMLSerializer = originalSerializer
  })
  globalThis.XMLHttpRequest = class {
    status = 200
    statusText = 'OK'
    responseText = ''
    open(_method, url) { this._url = url }
    send() {
      if (Object.hasOwn(files, this._url)) {
        this.responseText = files[this._url]
        queueMicrotask(() => this.onload?.())
      } else {
        this.status = 404
        this.statusText = 'Not Found'
        queueMicrotask(() => this.onload?.())
      }
    }
  }
  globalThis.DOMParser = class {
    parseFromString(text) { return parseMiniSvg(text) }
  }
  globalThis.XMLSerializer = class {
    serializeToString(doc) { return serializeMiniSvg(doc) }
  }
}

function searchSymbols(query) {
  const term = query.trim().toLocaleLowerCase()
  return imgGroups
    .flatMap(group => group.children)
    .filter(item => [item.name, item.keywords].some(value => value?.toLocaleLowerCase().includes(term)))
    .map(item => item.id)
}

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    plugins: [{
      name: 'mock-svg-asset-url',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id.endsWith('.svg') && importer) {
          return `\0svg-asset:${path.resolve(path.dirname(importer), id)}`
        }
      },
      load(id) {
        if (id.startsWith('\0svg-asset:')) {
          return `export default ${JSON.stringify(id.slice('\0svg-asset:'.length))}`
        }
      },
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  ;({ createSymbol } = await server.ssrLoadModule('/src/dxEditor/symbol.ts'))
  ;({ default: mods } = await server.ssrLoadModule('/src/dxEditor/components/leftPanel/metafile/imgs/mods/index.ts'))
  ;({ default: imgGroups } = await server.ssrLoadModule('/src/dxEditor/components/leftPanel/metafile/imgs/index.ts'))
})

after(async () => { await server?.close() })

test('catalog preserves all 24 legacy symbols and registers the new non-duplicate station symbols', () => {
  const modIds = mods.map(item => item.id)
  assert.equal(new Set(modIds).size, modIds.length, 'symbol ids must be unique')
  assert.equal(modIds.length, LEGACY_IDS.length + NEW_SYMBOL_SPECS.length)

  for (const id of LEGACY_IDS) {
    assert.ok(modIds.includes(id), `legacy symbol ${id} must remain registered`)
  }

  const groupByKey = new Map(imgGroups.map(group => [group.key, group]))
  for (const spec of NEW_SYMBOL_SPECS) {
    assert.ok(modIds.includes(spec.id), `new symbol ${spec.id} must be registered in mods`)
    const group = groupByKey.get(spec.groupKey)
    assert.ok(group, `group ${spec.groupKey} must exist`)
    assert.ok(
      group.children.some(item => item.id === spec.id),
      `new symbol ${spec.id} must be assigned to group ${spec.groupKey}`
    )
  }

  const groupedIds = imgGroups.flatMap(group => group.children.map(item => item.id))
  assert.equal(groupedIds.length, modIds.length, 'every symbol must appear in exactly one group')
  assert.equal(new Set(groupedIds).size, modIds.length)
})

test('new SVGs use unified dark-blue engineering style and parse exact port geometry', async t => {
  const files = {}
  for (const spec of NEW_SYMBOL_SPECS) {
    const filePath = path.join(MODS_DIR, `${spec.id}.svg`)
    assert.ok(fs.existsSync(filePath), `SVG file missing: ${filePath}`)
    const xml = fs.readFileSync(filePath, 'utf8')
    assert.match(xml, /stroke="#254F82"/i, `${spec.id}.svg should use unified dark-blue engineering stroke #254F82`)
    const xmlWithoutNs = xml.replace(/\sxmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')
    assert.doesNotMatch(xmlWithoutNs, /<script|javascript:|https?:|xlink:href|href=/i, `${spec.id}.svg must stay static and safe`)
    files[spec.id] = xml
  }

  withSvgMocks(t, files)

  for (const spec of NEW_SYMBOL_SPECS) {
    const symbol = await createSymbol(spec.id, spec.id)
    assert.equal(symbol.name, spec.id)
    assert.deepEqual(symbol.userData.portSize, spec.size, `${spec.id} portSize mismatch`)
    assert.equal(symbol.userData.ellipseData.length, spec.ports.length, `${spec.id} port count mismatch`)

    for (let i = 0; i < spec.ports.length; i++) {
      const actual = symbol.userData.ellipseData[i]
      const expected = spec.ports[i]
      assert.ok(Math.abs(actual.x - expected.x) <= 1e-4, `${spec.id} port[${i}].x expected ${expected.x}, got ${actual.x}`)
      assert.ok(Math.abs(actual.y - expected.y) <= 1e-4, `${spec.id} port[${i}].y expected ${expected.y}, got ${actual.y}`)
      assert.ok(actual.x >= 0 && actual.x <= spec.size[0], `${spec.id} port[${i}].x out of bounds`)
      assert.ok(actual.y >= 0 && actual.y <= spec.size[1], `${spec.id} port[${i}].y out of bounds`)
    }

    for (let i = 0; i < spec.ports.length; i++) {
      for (let j = i + 1; j < spec.ports.length; j++) {
        const dist = Math.hypot(
          symbol.userData.ellipseData[i].x - symbol.userData.ellipseData[j].x,
          symbol.userData.ellipseData[i].y - symbol.userData.ellipseData[j].y
        )
        assert.ok(dist >= 20, `${spec.id} ports ${i} and ${j} are too close (${dist}px)`)
      }
    }
  }
})

test('all built-in SVGs remain parseable by createSymbol with valid ports', async t => {
  const files = {}
  for (const item of mods) {
    const filePath = path.join(MODS_DIR, `${item.id}.svg`)
    assert.ok(fs.existsSync(filePath), `SVG file missing for ${item.id}`)
    files[item.id] = fs.readFileSync(filePath, 'utf8')
  }
  withSvgMocks(t, files)

  for (const item of mods) {
    const symbol = await createSymbol(item.id, item.name)
    assert.equal(symbol.name, item.name)
    assert.ok(symbol.userData.portSize[0] > 0 && symbol.userData.portSize[1] > 0)
    assert.ok(symbol.userData.ellipseData.length >= 1, `${item.id} should expose at least 1 port`)
  }
})

test('search keywords cover switch codes (QF/QS/FU/MOA), metering (CT/PT), and new energy/station symbols', () => {
  assert.deepEqual(searchSymbols('QF').sort(), ['断路器1', '断路器2', '断路器3'].sort())
  assert.ok(searchSymbols('QS').includes('刀闸'))
  assert.ok(searchSymbols('地刀').includes('接地刀闸'))
  assert.ok(searchSymbols('ES').includes('接地刀闸'))
  assert.ok(searchSymbols('FU').includes('熔断器'))
  assert.ok(searchSymbols('MOA').includes('避雷器'))
  assert.ok(searchSymbols('CT').includes('电流互感器'))
  assert.ok(searchSymbols('PT').includes('电压互感器'))

  const newEnergyHits = searchSymbols('新能源')
  for (const id of ['光伏电源', '风电机组', '并网逆变器', '储能变流器', '储能电池簇', '充电桩']) {
    assert.ok(newEnergyHits.includes(id), `query "新能源" should include ${id}`)
  }

  assert.ok(searchSymbols('WTG').includes('风电机组'))
  assert.ok(searchSymbols('PCS').includes('储能变流器'))
  assert.ok(searchSymbols('BESS').includes('储能变流器'))
  assert.ok(searchSymbols('BESS').includes('储能电池簇'))
  assert.ok(searchSymbols('INV').includes('并网逆变器'))
  assert.ok(searchSymbols('EV').includes('充电桩'))
  assert.ok(searchSymbols('所用变').includes('站用变'))
  assert.ok(searchSymbols('消弧').includes('消弧线圈'))
  assert.ok(searchSymbols('DFW').includes('电缆分支箱'))
  assert.ok(searchSymbols('分接箱').includes('电缆分支箱'))
})

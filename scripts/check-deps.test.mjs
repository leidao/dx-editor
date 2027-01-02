import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkDeps } from './check-deps.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const GUARD_SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-deps.mjs')

function makeTempFixture(files, baselineEntries = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dx-dep-guard-'))
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(dir, relPath)
    fs.mkdirSync(path.dirname(absPath), { recursive: true })
    fs.writeFileSync(absPath, content, 'utf8')
  }
  const baselinePath = path.join(dir, 'scripts', 'dep-baseline.json')
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true })
  fs.writeFileSync(baselinePath, JSON.stringify({ entries: baselineEntries }, null, 2), 'utf8')
  return { dir, baselinePath }
}

test('真实仓库执行 check-deps 退出码 0，0 新增违规', () => {
  const res = checkDeps({ rootDir: REPO_ROOT })
  assert.equal(res.ok, true, `存在未消解的依赖违规: ${JSON.stringify(res.errors)}`)
  const out = execFileSync(process.execPath, [GUARD_SCRIPT], {
    cwd: REPO_ROOT,
    encoding: 'utf8'
  })
  assert.match(out, /\[DX-DEP-GUARD\] 检查通过/)
})

test('DX-DEP-001：拦截 src/core 运行时导入 react/antd/dxCanvas 及访问 window/document，放行 import type 且零容忍基线', () => {
  const { dir, baselinePath } = makeTempFixture(
    {
      'src/dxCanvas/index.ts': 'export class Group {}\nexport type IObject = { tag: string }\n',
      'src/core/clean.ts': "import type { IObject } from '@dx/canvas'\nexport const ok = (x: IObject) => x.tag\n",
      'src/core/badReact.ts': "import React from 'react'\nexport const x = React\n",
      'src/core/badCanvas.ts': "import { Group } from '../dxCanvas/index'\nexport const g = Group\n",
      'src/core/badDom.ts': 'export const title = () => document.title + window.innerWidth\n',
      'src/core/longFile.ts': Array.from({ length: 305 }, (_, i) => `export const v${i} = ${i}`).join('\n')
    },
    [{ rule: 'DX-DEP-001', from: 'src/core/badReact.ts', target: 'react' }]
  )

  try {
    const res = checkDeps({ rootDir: dir, baselinePath })
    assert.equal(res.ok, false)
    assert.ok(res.errors.every(e => e.rule === 'DX-DEP-001'))
    // 1 条基线非法豁免 + badReact + badCanvas + document + window = 5 条 DX-DEP-001
    assert.equal(res.errors.length, 5)
    assert.equal(res.errors.some(e => e.from === 'src/core/clean.ts'), false)
    assert.equal(res.warnings.length, 1)
    assert.match(res.warnings[0], /longFile\.ts.*305 行/)

    assert.throws(
      () => execFileSync(process.execPath, [GUARD_SCRIPT, '--root', dir], { stdio: 'pipe' }),
      err => {
        const stderr = String(err.stderr || '')
        assert.match(stderr, /\[DX-DEP-001\]/)
        assert.match(stderr, /修复指引/)
        return true
      }
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('DX-DEP-002 & DX-DEP-003：拦截新增跨层运行时导入与动态 import，放行既有基线与 import type，提示已消除的历史基线', () => {
  const { dir, baselinePath } = makeTempFixture(
    {
      'src/dxEditor/theme.ts': 'export const toggle = () => {}\nexport type Theme = "light" | "dark"\n',
      'src/dxEditor/wire.ts': 'export const snap = () => {}\n',
      'src/nodemap/types.ts': 'export const REGIMES = []\nexport type Regime = string\n',
      'src/nodemap/case.ts': 'export const loadCase = () => {}\n',
      'src/monitor/legacyOk.ts': "import { toggle } from '@/dxEditor/theme'\nexport const t = toggle\n",
      'src/monitor/typeOnlyOk.ts': "import type { Theme } from '../dxEditor/theme'\nexport type T = Theme\n",
      'src/monitor/newBad002.ts': "import { snap } from '../dxEditor/wire'\nexport const s = snap\n",
      'src/monitor/preview/legacyPreview.ts':
        "import { REGIMES } from '@/nodemap/types'\nimport type { Regime } from '@/nodemap/types'\nexport type R = Regime\nexport const r = REGIMES\n",
      'src/monitor/preview/newBad003.ts': "export const load = () => import('../../nodemap/case')\n"
    },
    [
      { rule: 'DX-DEP-002', from: 'src/monitor/legacyOk.ts', target: 'src/dxEditor/theme' },
      { rule: 'DX-DEP-002', from: 'src/monitor/removedLegacy.ts', target: 'src/dxEditor/wire' },
      { rule: 'DX-DEP-003', from: 'src/monitor/preview/legacyPreview.ts', target: 'src/nodemap/types' }
    ]
  )

  try {
    const res = checkDeps({ rootDir: dir, baselinePath })
    assert.equal(res.ok, false)
    const rules = res.errors.map(e => `${e.rule}:${e.from}->${e.target}`).sort()
    assert.deepEqual(rules, [
      'DX-DEP-002:src/monitor/newBad002.ts->src/dxEditor/wire',
      'DX-DEP-003:src/monitor/preview/newBad003.ts->src/nodemap/case'
    ])
    assert.equal(res.staleBaselineEntries.length, 1)
    assert.equal(res.staleBaselineEntries[0].from, 'src/monitor/removedLegacy.ts')

    assert.throws(
      () => execFileSync(process.execPath, [GUARD_SCRIPT, '--root', dir], { stdio: 'pipe' }),
      err => {
        const stderr = String(err.stderr || '')
        assert.match(stderr, /\[DX-DEP-002\]/)
        assert.match(stderr, /\[DX-DEP-003\]/)
        assert.match(stderr, /\[TIP\].*已消除/)
        return true
      }
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('DX-DEP-004 & DX-CYCLE-001：白名单拦截 src/shared 越界依赖（含上层目录与入口文件 App/main）及 Tarjan SCC 运行时循环依赖，放行白名单目录与纯 import type', () => {
  const { dir, baselinePath } = makeTempFixture({
    'src/App.tsx': 'export const App = () => null\nexport type AppMode = "edit" | "preview"\n',
    'src/main.tsx': 'export const boot = 1\n',
    'src/dxCanvas/index.ts': 'export class Vector2 {}\n',
    'src/dxEditor/a.ts': "import { bVal } from './b'\nexport const aVal = bVal + 1\n",
    'src/dxEditor/b.ts': "import { aVal } from './a'\nexport const bVal = aVal + 1\n",
    'src/core/typeA.ts': "import type { TypeB } from '#core/typeB'\nexport type TypeA = { b?: TypeB }\nexport const x = 1\n",
    'src/core/typeB.ts': "import type { TypeA } from '#core/typeA'\nimport { x } from '#core/typeA'\nexport type TypeB = { a?: TypeA }\nexport const y = x + 1\n",
    'src/shared/goodShared.ts':
      "import { x } from '#core/typeA'\nimport { Vector2 } from '@dx/canvas'\nimport type { AppMode } from '@/App'\nexport type M = AppMode\nexport const ok = [x, Vector2]\n",
    'src/shared/badShared.ts': "import { aVal } from '@/dxEditor/a'\nexport const s = aVal\n",
    'src/shared/badEntryApp.ts': "import { App } from '@/App'\nexport const appRef = App\n",
    'src/shared/badEntryMain.ts': "import { boot } from '../main'\nexport const bRef = boot\n"
  })

  try {
    const res = checkDeps({
      rootDir: dir,
      baselinePath,
      cycleCheckPrefixes: ['src/']
    })
    assert.equal(res.ok, false)
    assert.equal(res.errors.some(e => e.from === 'src/shared/goodShared.ts'), false)
    assert.equal(
      res.errors.some(
        e => e.rule === 'DX-DEP-004' && e.from === 'src/shared/badShared.ts' && e.target === 'src/dxEditor/a'
      ),
      true
    )
    assert.equal(
      res.errors.some(
        e => e.rule === 'DX-DEP-004' && e.from === 'src/shared/badEntryApp.ts' && e.target === 'src/App'
      ),
      true
    )
    assert.equal(
      res.errors.some(
        e => e.rule === 'DX-DEP-004' && e.from === 'src/shared/badEntryMain.ts' && e.target === 'src/main'
      ),
      true
    )
    assert.equal(res.errors.some(e => e.rule === 'DX-CYCLE-001' && e.detail.includes('src/dxEditor/a.ts')), true)
    assert.equal(res.errors.some(e => e.detail.includes('src/core/typeA.ts')), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('DX-DEP-005：拦截 src/dxCanvas 业务/外部导入与外层生产源码深路径导入，放行 @dx/canvas 与 @dx/canvas/schema', () => {
  const { dir, baselinePath } = makeTempFixture(
    {
      'src/core/types.ts': 'export type CoreDoc = { id: string }\n',
      'src/dxEditor/editor.ts': 'export const editorName = "dx"\n',
      'src/monitor/model.ts': 'export const SCHEMA_VERSION = 2\n',
      'src/nodemap/case.ts': 'export const caseId = "nm"\n',
      'src/shared/theme.ts': 'export const theme = "light"\n',
      'src/dxCanvas/schema.ts': 'export const MAX_CURVE_KNOTS = 2048\nexport type PathKind = "straight"\n',
      'src/dxCanvas/objects/Line.ts': 'export type LineJumpArc = { segmentIndex: number }\nexport class Line {}\n',
      'src/dxCanvas/event/index.ts': 'export class IPointerEvent {}\n',
      'src/dxCanvas/index.ts': "export * from './schema'\nexport * from './objects/Line'\nexport * from './event'\n",
      'src/dxCanvas/badCore.ts': "import type { CoreDoc } from '#core/types'\nexport type T = CoreDoc\n",
      'src/dxCanvas/badEditor.ts': "import { editorName } from '@/dxEditor/editor'\nexport const e = editorName\n",
      'src/dxCanvas/badMonitor.ts': "import { SCHEMA_VERSION } from '@/monitor/model'\nexport const v = SCHEMA_VERSION\n",
      'src/dxCanvas/badNodemap.ts': "import { caseId } from '@/nodemap/case'\nexport const c = caseId\n",
      'src/dxCanvas/badShared.ts': "import { theme } from '@/shared/theme'\nexport const t = theme\n",
      'src/dxCanvas/badReact.ts': "import React from 'react'\nimport { Button } from 'antd'\nexport const ui = [React, Button]\n",
      'src/dxEditor/goodConsumer.ts':
        "import { Line, IPointerEvent } from '@dx/canvas'\nimport { MAX_CURVE_KNOTS, type PathKind } from '@dx/canvas/schema'\nexport const ok = [Line, IPointerEvent, MAX_CURVE_KNOTS] as const\nexport type K = PathKind\n",
      'src/monitor/goodSchemaOnly.ts':
        "import { MAX_CURVE_KNOTS } from '@dx/canvas/schema'\nexport const limit = MAX_CURVE_KNOTS\n",
      'src/dxEditor/badDeepEvent.ts': "import { IPointerEvent } from '@/dxCanvas/event'\nexport const ev = IPointerEvent\n",
      'src/shared/badDeepType.ts': "import type { LineJumpArc } from '@/dxCanvas/objects/Line'\nexport type A = LineJumpArc\n",
      'src/monitor/badRelDeep.ts': "import { MAX_CURVE_KNOTS } from '../dxCanvas/schema'\nexport const k = MAX_CURVE_KNOTS\n",
      'src/dxEditor/badAliasSubpath.ts': "import { Line } from '@dx/canvas/objects/Line'\nexport const l = Line\n"
    },
    [{ rule: 'DX-DEP-005', from: 'src/dxEditor/badDeepEvent.ts', target: 'src/dxCanvas/event' }]
  )

  try {
    const res = checkDeps({ rootDir: dir, baselinePath })
    assert.equal(res.ok, false)
    const dep005 = res.errors.filter(e => e.rule === 'DX-DEP-005')
    // 1 条非法基线豁免 + 7 条 dxCanvas 内部越界（core/editor/monitor/nodemap/shared/react/antd）+ 4 条外层深路径 = 12 条
    assert.equal(dep005.length, 12)
    assert.equal(res.errors.some(e => e.from === 'src/dxEditor/goodConsumer.ts'), false)
    assert.equal(res.errors.some(e => e.from === 'src/monitor/goodSchemaOnly.ts'), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

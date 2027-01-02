import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLI_PATH = path.join(REPO_ROOT, 'scripts', 'dx-cli.ts')
const CHENGJIANG_PATH = path.join(REPO_ROOT, 'examples', 'chengjiang-110kV.json')

function runDx(args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8'
  })
}

function fileSignature(filePath) {
  const buf = fs.readFileSync(filePath)
  const stat = fs.statSync(filePath)
  return {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    sha256: crypto.createHash('sha256').update(buf).digest('hex')
  }
}

test('dx validate：真实澄江 110kV 退出码 0，支持合法 userData.anchor 白名单并拒绝非法 anchor / 漂移导线', () => {
  const okRes = runDx(['validate', CHENGJIANG_PATH, '--json'])
  assert.equal(okRes.status, 0, okRes.stderr)
  const report = JSON.parse(okRes.stdout)
  assert.equal(report.ok, true)
  assert.equal(report.objectCount, 247)
  assert.equal(report.errors.length, 0)

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dx-cli-validate-'))
  try {
    // 1. 合法 userData.anchor 通过 normalizeDocument 与 validate
    const validAnchored = JSON.parse(fs.readFileSync(CHENGJIANG_PATH, 'utf8'))
    validAnchored.children.push({
      tag: 'Text',
      uuid: 'lbl-anchored-ok',
      name: '挂靠测试',
      text: '挂靠测试',
      position: [450, 87],
      userData: { anchor: { id: 'q101', dx: 30, dy: 0 } }
    })
    const validPath = path.join(tmpDir, 'valid-anchor.json')
    fs.writeFileSync(validPath, JSON.stringify(validAnchored))
    const validRun = runDx(['validate', validPath, '--json'])
    assert.equal(validRun.status, 0, validRun.stderr)
    assert.equal(JSON.parse(validRun.stdout).ok, true)

    // 2. 非法 userData.anchor（空 id 或非有限 dx）被 Schema 白名单拒绝，退出码非 0
    const badAnchored = JSON.parse(fs.readFileSync(CHENGJIANG_PATH, 'utf8'))
    badAnchored.children.push({
      tag: 'Text',
      uuid: 'lbl-anchored-bad',
      name: '坏挂靠',
      text: '坏挂靠',
      position: [0, 0],
      userData: { anchor: { id: '', dx: 10, dy: 20 } }
    })
    const badPath = path.join(tmpDir, 'bad-anchor.json')
    fs.writeFileSync(badPath, JSON.stringify(badAnchored))
    const badRun = runDx(['validate', badPath, '--json'])
    assert.notEqual(badRun.status, 0)
    const badReport = JSON.parse(badRun.stdout)
    assert.equal(badReport.ok, false)
    assert.equal(badReport.errors[0]?.code, 'INVALID_ANCHOR_ID')

    // 3. 导线端点坐标漂移超过 1e-6 被 validateDrawingWireEndpoints 检出，退出码非 0
    const drifted = JSON.parse(fs.readFileSync(CHENGJIANG_PATH, 'utf8'))
    const wire = drifted.children.find(c => c.uuid === 'q101-lower')
    wire.points[1][0] += 5
    const driftPath = path.join(tmpDir, 'drifted-wire.json')
    fs.writeFileSync(driftPath, JSON.stringify(drifted))
    const driftRun = runDx(['validate', driftPath, '--json'])
    assert.notEqual(driftRun.status, 0)
    const driftReport = JSON.parse(driftRun.stdout)
    assert.equal(driftReport.ok, false)
    assert.equal(driftReport.errors[0]?.code, 'WIRE_ENDPOINT_DRIFT')
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('dx summary：紧凑文本与 --json 均零 SVG 泄漏且支持 --page 过滤', () => {
  const txtRes = runDx(['summary', CHENGJIANG_PATH])
  assert.equal(txtRes.status, 0, txtRes.stderr)
  assert.equal(txtRes.stdout.includes('data:image/'), false)
  assert.ok(txtRes.stdout.includes('母线(6):'))
  assert.ok(txtRes.stdout.includes('设备(46):'))

  const jsonRes = runDx(['summary', CHENGJIANG_PATH, '--json'])
  assert.equal(jsonRes.status, 0, jsonRes.stderr)
  const parsed = JSON.parse(jsonRes.stdout)
  assert.equal(parsed.busbars.length, 6)
  assert.equal(parsed.devices.length, 46)
  assert.equal(parsed.wires.length, 52)

  const badPage = runDx(['summary', CHENGJIANG_PATH, '--page', 'no-such-page'])
  assert.notEqual(badPage.status, 0)
})

test('dx apply-ops --dry-run：合法包退出码 0、非法包退出码非 0，且原文件 mtime 与 SHA-256 零变化', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dx-cli-ops-'))
  try {
    const targetDocPath = path.join(tmpDir, 'chengjiang-copy.json')
    fs.copyFileSync(CHENGJIANG_PATH, targetDocPath)
    // 回拨 mtime 确保即便发生任何隐藏写入也会立刻改变 mtimeMs
    const fixedTime = new Date('2025-06-01T00:00:00.000Z')
    fs.utimesSync(targetDocPath, fixedTime, fixedTime)
    const sigBefore = fileSignature(targetDocPath)

    // 1. 合法操作包：退出码 0，输出 + 新增摘要行，原文件 mtime/SHA-256 零变化
    const validOpsPath = path.join(tmpDir, 'valid-ops.json')
    fs.writeFileSync(
      validOpsPath,
      JSON.stringify([
        { op: 'addDevice', symbol: '断路器', id: 'q916', name: '新增馈线开关', near: 'b10-1', side: 'bottom' },
        { op: 'addDevice', symbol: '负荷', id: 'q916-load', name: '新增馈线负荷', near: 'q916', side: 'bottom', gap: 90 },
        { op: 'connect', from: 'b10-1', to: 'q916:1', wireId: 'q916-bus' },
        { op: 'connect', from: 'q916:0', to: 'q916-load:0', wireId: 'q916-out' }
      ])
    )
    const okRun = runDx(['apply-ops', targetDocPath, validOpsPath, '--dry-run'])
    assert.equal(okRun.status, 0, okRun.stderr)
    assert.ok(okRun.stdout.includes('+ 新增设备 q916'))
    assert.deepEqual(fileSignature(targetDocPath), sigBefore, '合法预演绝不能触碰原工程文件')

    const okJsonRun = runDx(['apply-ops', targetDocPath, validOpsPath, '--dry-run', '--json'])
    assert.equal(okJsonRun.status, 0)
    const okPayload = JSON.parse(okJsonRun.stdout)
    assert.equal(okPayload.ok, true)
    assert.equal(okPayload.counts.added, 6)
    assert.deepEqual(fileSignature(targetDocPath), sigBefore)

    // 2. 非法操作包（引用不存在的目标 ID）：退出码非 0，返回 OP_TARGET_NOT_FOUND，原文件零变化
    const badOpsPath = path.join(tmpDir, 'bad-ops.json')
    fs.writeFileSync(
      badOpsPath,
      JSON.stringify([{ op: 'connect', from: 'ghost-node:0', to: 'b10-1' }])
    )
    const badRun = runDx(['apply-ops', targetDocPath, badOpsPath, '--dry-run', '--json'])
    assert.notEqual(badRun.status, 0)
    const badPayload = JSON.parse(badRun.stdout)
    assert.equal(badPayload.ok, false)
    assert.equal(badPayload.issues[0]?.code, 'OP_TARGET_NOT_FOUND')
    assert.deepEqual(fileSignature(targetDocPath), sigBefore, '非法预演绝不能触碰原工程文件')

    // 3. 未传 --dry-run 时同样拒绝执行且原文件零变化
    const noDryRun = runDx(['apply-ops', targetDocPath, validOpsPath])
    assert.notEqual(noDryRun.status, 0)
    assert.deepEqual(fileSignature(targetDocPath), sigBefore)

    // 4. 验证 package.json 中 pnpm run dx 入口（无 -- 与带 -- 透传）均可用
    const viaNpmScript = execFileSync('pnpm', ['--silent', 'run', 'dx', 'validate', CHENGJIANG_PATH], {
      cwd: REPO_ROOT,
      encoding: 'utf8'
    })
    assert.ok(viaNpmScript.includes('[OK]'))
    const viaNpmDashDash = execFileSync('pnpm', ['--silent', 'run', 'dx', '--', 'validate', CHENGJIANG_PATH], {
      cwd: REPO_ROOT,
      encoding: 'utf8'
    })
    assert.ok(viaNpmDashDash.includes('[OK]'))
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('normalizeDocument：不含 anchor 的历史示例工程打开->保存->再打开逐字节一致且不注入 anchor', async () => {
  const { registerHooks } = await import('node:module')
  const { pathToFileURL } = await import('node:url')
  const srcRootUrl = pathToFileURL(path.join(REPO_ROOT, 'src') + path.sep).href
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === '@dx/canvas/schema') {
        return nextResolve(new URL('dxCanvas/schema.ts', srcRootUrl).href, context)
      }
      if (specifier === '@dx/canvas') {
        return nextResolve(new URL('dxCanvas/index.ts', srcRootUrl).href, context)
      }
      if (specifier.startsWith('@/')) {
        return nextResolve(new URL(specifier.slice(2) + '.ts', srcRootUrl).href, context)
      }
      if (
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        context.parentURL?.startsWith(srcRootUrl) &&
        !/\.[a-z0-9]+$/i.test(specifier)
      ) {
        return nextResolve(specifier + '.ts', context)
      }
      return nextResolve(specifier, context)
    }
  })
  const { normalizeDocument } = await import(new URL('monitor/document.ts', srcRootUrl).href)

  for (const name of ['chengjiang-110kV.json', '10kV-feeder.json', 'renewable-station.json']) {
    const raw = fs.readFileSync(path.join(REPO_ROOT, 'examples', name), 'utf8')
    const pass1 = normalizeDocument(JSON.parse(raw))
    const saved1 = JSON.stringify(pass1)
    assert.equal(saved1.includes('"anchor"'), false, `${name} 不得自动注入任何 anchor 字段`)
    const pass2 = normalizeDocument(JSON.parse(saved1))
    const saved2 = JSON.stringify(pass2)
    assert.equal(saved2, saved1, `${name} 打开->保存->再打开必须逐字节一致`)
  }
})

test('dx compile-dsl：纯 Node 24 编译全部 4 套官方预设、--out 写盘均 100% 通过 dx validate（0 漂移）、--dry-run 不写盘、非法输入精准报行号', async () => {
  const { ALL_DSL_PRESETS, PRESET_10KV_DUAL_BUS_DSL } = await import('#core/dsl/index')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dx-cli-compile-dsl-'))
  try {
    const dslPath = path.join(tmpDir, 'dual-bus.dsl')
    fs.writeFileSync(dslPath, PRESET_10KV_DUAL_BUS_DSL, 'utf8')

    // 1. --dry-run（同时携带 --out 时亦不得落盘）
    const dryOutPath = path.join(tmpDir, 'should-not-write.dx.json')
    const dryRunRes = runDx(['compile-dsl', dslPath, '--out', dryOutPath, '--dry-run'])
    assert.equal(dryRunRes.status, 0, dryRunRes.stderr)
    assert.ok(dryRunRes.stdout.includes('[DRY-RUN OK]'))
    assert.ok(dryRunRes.stdout.includes('1 页，13 台设备，2 条母线，14 条导线，0 错误，0 告警'))
    assert.equal(fs.existsSync(dryOutPath), false, '--dry-run 模式严禁写盘')

    // 2. 正常编译 + --out 写出标准 Schema v2 JSON，并通过 dx summary / dx validate 完整链路校验
    const outPath = path.join(tmpDir, 'out', 'dual-bus.dx.json')
    const writeRes = runDx(['compile-dsl', dslPath, '--out', outPath])
    assert.equal(writeRes.status, 0, writeRes.stderr)
    assert.ok(writeRes.stdout.includes('[OK]'))
    assert.ok(writeRes.stdout.includes(outPath))
    assert.equal(fs.existsSync(outPath), true)

    const writtenDoc = JSON.parse(fs.readFileSync(outPath, 'utf8'))
    assert.equal(writtenDoc.schemaVersion, 2)
    assert.equal(writtenDoc.project.name, '10kV 双母线分段配电室')

    const sumRes = runDx(['summary', outPath, '--json'])
    assert.equal(sumRes.status, 0, sumRes.stderr)
    const sumPayload = JSON.parse(sumRes.stdout)
    assert.equal(sumPayload.busbars.length, 2)
    assert.equal(sumPayload.devices.length, 13)
    assert.equal(sumPayload.wires.length, 14)

    // 2b. 全部 4 套官方预设（dual-bus-10kv / pv-ess-station / water-dual-pump-hx / interlock-10kv-bay）
    // 执行 compile-dsl --out 后串联 dx validate --json，4/4 必须返回退出码 0 且 0 处 WIRE_ENDPOINT_DRIFT
    assert.equal(ALL_DSL_PRESETS.length, 4)
    for (const preset of ALL_DSL_PRESETS) {
      const presetDslPath = path.join(tmpDir, `${preset.id}.dsl`)
      const presetOutPath = path.join(tmpDir, 'out', `${preset.id}.dx.json`)
      fs.writeFileSync(presetDslPath, preset.source, 'utf8')
      const compRes = runDx(['compile-dsl', presetDslPath, '--out', presetOutPath])
      assert.equal(compRes.status, 0, `${preset.id} compile-dsl 应成功: ${compRes.stderr}`)
      const valRes = runDx(['validate', presetOutPath, '--json'])
      assert.equal(valRes.status, 0, `${preset.id} dx validate 应退出码 0: ${valRes.stdout} ${valRes.stderr}`)
      const valPayload = JSON.parse(valRes.stdout)
      assert.equal(valPayload.ok, true, `${preset.id} validate ok 应为 true`)
      assert.deepEqual(valPayload.errors, [], `${preset.id} 应 0 处 WIRE_ENDPOINT_DRIFT 或其他错误`)
    }

    // 3. --json 输出格式及前置 -- 兼容
    const jsonRes = runDx(['--', 'compile-dsl', dslPath, '--dry-run', '--json'])
    assert.equal(jsonRes.status, 0, jsonRes.stderr)
    const jsonPayload = JSON.parse(jsonRes.stdout)
    assert.equal(jsonPayload.ok, true)
    assert.equal(jsonPayload.dryRun, true)
    assert.equal(jsonPayload.written, false)
    assert.deepEqual(jsonPayload.counts, {
      pages: 1,
      devices: 13,
      busbars: 2,
      wires: 14,
      ties: 1,
      objects: 44
    })

    // 4. 非法 DSL 与越界输入：返回非零退出码、精确行号诊断且不生成脏输出文件
    const badDslPath = path.join(tmpDir, 'bad.dsl')
    const badOutPath = path.join(tmpDir, 'bad-out.json')
    fs.writeFileSync(
      badDslPath,
      [
        '页面 "错误诊断测试"',
        '电源 S1 "进线"',
        '两卷变 T1 "主变"',
        '未知设备 X9 "非法图元"',
        'S1 -> GHOST',
        'T1:8 -> S1'
      ].join('\n'),
      'utf8'
    )
    const badTxtRes = runDx(['compile-dsl', badDslPath, '--out', badOutPath])
    assert.equal(badTxtRes.status, 1)
    assert.ok(badTxtRes.stderr.includes('[UNKNOWN_SYMBOL] 第 4 行'))
    assert.ok(badTxtRes.stderr.includes('[UNKNOWN_NODE_REF] 第 5 行'))
    assert.ok(badTxtRes.stderr.includes('[PORT_OUT_OF_RANGE] 第 6 行'))
    assert.equal(fs.existsSync(badOutPath), false, '编译失败时绝不写出文件')

    const badJsonRes = runDx(['compile-dsl', badDslPath, '--json'])
    assert.equal(badJsonRes.status, 1)
    const badJson = JSON.parse(badJsonRes.stdout)
    assert.equal(badJson.ok, false)
    assert.deepEqual(
      badJson.errors.map(e => [e.line, e.code]),
      [
        [4, 'UNKNOWN_SYMBOL'],
        [5, 'UNKNOWN_NODE_REF'],
        [6, 'PORT_OUT_OF_RANGE']
      ]
    )
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

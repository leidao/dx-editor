import path from 'node:path'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, createPoint, emptyProject, exportRuntimeCsv
before(async () => {
  server = await createServer({
    configFile: false, resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true }
  })
  const load = name => server.ssrLoadModule('/src/monitor/' + name + '.ts')
  ;({ createPoint, emptyProject } = await load('model'))
  ;({ exportRuntimeCsv } = await load('recordCsv'))
})
after(() => server?.close())

const captured = '2026-12-16T12:34:56.789Z'
const sampled = '2026-12-16T12:34:50.001Z'
const ts = Date.parse(sampled)
const common = '快照时间,设备编码,设备名称,测点ID,测点名称,字段路径,数据源名称,接入方式,单位,类型'
const samples = common + ',采样时间,质量,原始值,显示值,下限,上限,状态'
const alarms = common + ',告警ID,告警类型,触发值,对应限值,触发时间,是否确认,确认时间,当前状态,恢复时间,停止采集时间'
const trend = common + ',记录时间,采样时间,质量,原始值,断点'
const csv = (...rows) => '\uFEFF' + rows.join('\r\n') + '\r\n'
const good = value => ({ value, ts, quality: 'good' })

function fixture() {
  const project = emptyProject('一号站')
  project.entities.push({ id: 'e1', code: 'T1', name: '主变', kind: '主变', voltage: '', location: '' })
  project.points.push(createPoint('e1', 'sim', { id: 'p', name: '温度', key: 't.v', low: -2, high: 0, unit: '℃' }))
  const live = { sources: {}, samples: {}, overrides: {}, history: {}, alarms: [] }
  const capture = { at: Date.parse(captured), live }
  return { project, live, save: range => exportRuntimeCsv(project, capture, range) }
}

test('empty tables have just a BOM, Chinese headers and CRLF, with a deterministic UTC filename', () => {
  const { project, save } = fixture()
  assert.deepEqual(save({ pointId: 'p' }), {
    filename: '一号站-测点趋势-温度-p-2026-12-16T12-34-56.789Z.csv', text: csv(trend), rowCount: 0
  })
  project.points.length = 0
  for (const [range, name, header] of [['samples', '测点快照', samples], ['alarms', '告警记录', alarms]]) {
    assert.deepEqual(save(range), {
      filename: '一号站-' + name + '-2026-12-16T12-34-56.789Z.csv', text: csv(header), rowCount: 0
    })
  }
})

test('filenames keep table and timestamp, strip unsafe characters and truncate at UTF-8 character boundaries', () => {
  const { project, save } = fixture()
  project.name = '../北站\\:*?"<>|\u0000\r\n' + '中😀'.repeat(40)
  project.points[0].name = '电流/' + '😃'.repeat(50)
  const filename = save({ pointId: 'p' }).filename
  assert.match(filename, /北站.*中😀.*测点趋势.*电流.*😃.*-p-2026-12-16T12-34-56\.789Z\.csv$/)
  assert.doesNotMatch(filename, /^\.\.|[\\/:*?"<>|\p{Cc}\p{Cs}\uFFFD]/u)
  assert.ok(Buffer.byteLength(filename) <= 255)
})

test('unknown points and non-numeric trends report actionable errors', () => {
  const { project, live, save } = fixture()
  assert.throws(() => save({ pointId: 'missing' }), /测点.*missing/)
  project.points[0].type = 'boolean'
  assert.throws(() => save({ pointId: 'p' }), /数值.*趋势/)
  live.alarms.push({ id: 'a', pointId: 'gone', kind: 'bad', at: ts, value: null, acknowledged: false })
  assert.throws(() => save('alarms'), /测点.*gone/)
})

const prefix = captured + ',T1,主变,p,温度,t.v,本地模拟,'
const automatic = prefix + '本地模拟,℃,数值,'
const manual = prefix + '手动模拟,℃,数值,'

test('samples follow project order and distinguish zero, false, literal text and valid empty strings', () => {
  const { project, live, save } = fixture()
  for (const kind of ['http', 'ws']) {
    project.sources.push({ ...project.sources[0], id: kind, name: '采集' + kind, kind, url: kind + '://private.test/?token=secret' })
    live.sources[kind] = { state: 'online', message: 'raw-response' }
  }
  project.points.push(
    createPoint('e1', 'http', { id: 'q', name: '位置', key: 'sw', type: 'boolean' }),
    createPoint('e1', 'ws', { id: 'r', name: '模式', key: 'mode', type: 'string' }),
    createPoint('e1', 'sim', { id: 's', name: '备注', key: 'note', type: 'string' })
  )
  live.samples = { q: good(false), s: good(''), r: good('false'), p: good(0) }
  live.overrides.p = good(0)
  const result = save('samples')
  assert.equal(result.rowCount, 4)
  assert.equal(result.text, csv(samples,
    manual + sampled + ',正常,0,0.0 ℃,-2,0,正常',
    captured + ',T1,主变,q,位置,sw,采集http,HTTP,"",开关,' + sampled + ',正常,false,分闸,,,正常',
    captured + ',T1,主变,r,模式,mode,采集ws,WebSocket,"",文本,' + sampled + ',正常,false,false,,,正常',
    captured + ',T1,主变,s,备注,note,本地模拟,本地模拟,"",文本,' + sampled + ',正常,"","",,,正常'))
  assert.doesNotMatch(result.text + result.filename, /private|token|secret|raw-response/)
})

test('formula prefixes and CSV delimiters in metadata, raw text and display text are escaped once', () => {
  const { project, live, save } = fixture()
  project.entities[0].code = '+T1'
  project.entities[0].name = '主变,"甲"\n乙'
  project.sources[0].name = "'原文"
  Object.assign(project.points[0], { name: '  =名称', key: '@路径', type: 'string', low: undefined, high: undefined })
  live.samples.p = good('-1,"负"\r\n数')
  const result = save('samples')
  assert.equal(result.rowCount, 1)
  const escaped = "\"'-1,\"\"负\"\"\r\n数\""
  assert.equal(result.text, csv(samples,
    captured + ",'+T1,\"主变,\"\"甲\"\"\n乙\",p,'  =名称,'@路径,''原文,本地模拟,℃,文本," +
    sampled + ',正常,' + escaped + ',' + escaped + ',,,正常'))
})

test('invalid qualities and non-finite or mistyped readings cannot leak stale values or invent missing times', () => {
  const { live, save } = fixture()
  for (const [sample, time, quality, status] of [
    [undefined, '', '离线', '通信中断'],
    [{ value: null, ts: 0, quality: 'offline' }, '', '离线', '通信中断'],
    [{ value: 98, ts, quality: 'stale' }, sampled, '已过期', '数据过期'],
    [{ value: null, ts: 1e20, quality: 'bad' }, '', '无效', '数据无效'],
    [good('3'), sampled, '无效', '数据无效'],
    [good(Infinity), sampled, '无效', '数据无效'],
    [good(NaN), sampled, '无效', '数据无效']
  ]) {
    live.samples.p = sample
    assert.equal(save('samples').text, csv(samples, automatic + time + ',' + quality + ',,,-2,0,' + status))
  }
  live.samples.p = good(-3.25)
  assert.equal(save('samples').text, csv(samples, automatic + sampled + ",正常,-3.25,'-3.3 ℃,-2,0,低于下限"))
  live.samples.p = good(1)
  assert.equal(save('samples').text, csv(samples, automatic + sampled + ',正常,1,1.0 ℃,-2,0,超上限'))
})

test('alarms keep trigger values, limits, source, acknowledgement and recovery in snapshot order', () => {
  const { live, save } = fixture()
  live.overrides.p = live.samples.p = good(0)
  const active = { id: 'a', pointId: 'p', kind: 'high', at: ts, value: 8, acknowledged: false }
  live.alarms = [
    active,
    { ...active, id: '=b', kind: 'low', value: -4, manual: true, acknowledged: true, acknowledgedAt: ts + 1, clearedAt: ts + 2 },
    { ...active, id: 'c', kind: 'offline', value: null, acknowledged: true, clearedAt: ts + 3 },
    { ...active, id: 'd', value: Infinity, clearedAt: ts + 4 },
    { ...active, id: 'e', acknowledged: true, acknowledgedAt: ts + 1, stoppedAt: ts + 5 }
  ]
  const result = save('alarms')
  assert.equal(result.rowCount, 5)
  assert.equal(result.text, csv(alarms,
    automatic + 'a,超上限,8,0,' + sampled + ',否,,活动,,',
    manual + "'=b,低于下限,-4,-2," + sampled + ',是,2026-12-16T12:34:50.002Z,已恢复,2026-12-16T12:34:50.003Z,',
    automatic + 'c,通信中断,,,' + sampled + ',是,,已恢复,2026-12-16T12:34:50.004Z,',
    automatic + 'd,超上限,,0,' + sampled + ',否,,已恢复,2026-12-16T12:34:50.005Z,',
    automatic + 'e,超上限,8,0,' + sampled + ',是,2026-12-16T12:34:50.002Z,手动断开,,2026-12-16T12:34:50.006Z'))
})

test('trends retain the first gap, its recording time, device time and historical manual flag', () => {
  const { project, live, save } = fixture()
  live.overrides.p = good(7)
  live.history.p = [
    good(-1),
    { value: -1, quality: 'stale', ts, recordedAt: ts + 1000 },
    { value: null, quality: 'offline', ts, recordedAt: ts + 2000 },
    { ...good(0), ts: ts + 3000, manual: true },
    { ...good(NaN), ts: ts + 4000 }
  ]
  const original = structuredClone({ project, live })
  const result = save({ pointId: 'p' })
  assert.equal(result.rowCount, 4)
  assert.equal(result.text, csv(trend,
    automatic + sampled + ',' + sampled + ',正常,-1,否',
    automatic + '2026-12-16T12:34:51.001Z,' + sampled + ',已过期,,是',
    manual + '2026-12-16T12:34:53.001Z,2026-12-16T12:34:53.001Z,正常,0,否',
    automatic + '2026-12-16T12:34:54.001Z,2026-12-16T12:34:54.001Z,无效,,是'))
  assert.deepEqual({ project, live }, original)
})

test('retains the latest 120 positions and 200 recoveries without dropping active alarms', () => {
  const { live, save } = fixture()
  live.history.p = Array.from({ length: 121 }, (_, i) => ({ ...good(i), ts: ts + i }))
  const series = save({ pointId: 'p' })
  assert.equal(series.rowCount, 120)
  assert.match(series.text.split('\r\n')[1], /,正常,1,否$/)
  const active = { id: 'active', pointId: 'p', kind: 'low', at: ts, value: -3, acknowledged: false }
  live.alarms = Array.from({ length: 201 }, (_, i) => ({ ...active, id: 'a' + i, clearedAt: ts + 201 - i }))
  live.alarms.push(...Array.from({ length: 201 }, (_, i) => ({ ...active, id: 's' + i, stoppedAt: ts + 201 - i })))
  live.alarms.push(active)
  const result = save('alarms')
  assert.equal(result.rowCount, 401)
  assert.match(result.text, /,s199,/)
  assert.doesNotMatch(result.text, /,s200,/)
  assert.match(result.text, /,active,/)
  assert.doesNotMatch(result.text, /,a200,/)
})

test('exports all 20,000 project points without paging or a partial last row', () => {
  const { project, live, save } = fixture()
  const template = project.points[0]
  project.points = Array.from({ length: 20000 }, (_, i) => {
    const id = 'p' + i
    live.samples[id] = good(i)
    return { ...template, id, key: 't.' + id }
  })
  const result = save('samples')
  assert.equal(result.rowCount, 20000)
  const rows = result.text.split('\r\n')
  assert.equal(rows.length, 20002)
  assert.match(rows[1], /,p0,温度,t.p0,/)
  assert.match(rows[20000], /,p19999,温度,t.p19999,.*正常,19999,19999\.0 ℃,-2,0,超上限$/)
})

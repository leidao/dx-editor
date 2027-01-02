import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import path from 'node:path'
import { createServer } from 'vite'

let server, Group, Img, Line, traceCircuit
before(async () => {
  globalThis.Image = class { src = '' }
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
  server = await createServer({ configFile:false,logLevel:'silent',appType:'custom',
    resolve:{alias:{'@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@':path.resolve('src')}},server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true} })
  ;({Group,Img,Line} = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({traceCircuit} = await server.ssrLoadModule('/src/dxEditor/connectionTrace.ts'))
})
after(() => server?.close())
const port = (targetId,portIndex=0) => ({targetId,portIndex})
const tap = (ratio,segmentIndex=0) => ({targetId:'bus',segmentIndex,ratio})
const wire = (uuid,start,end,key='wire') => new Line({uuid,points:[[0,0],[150,0]],
  userData:{role:key,connections:{start,end}}})
function fixture() {
  const root = new Group()
  const bus = new Line({uuid:'bus',points:[[0,0],[200,0],[200,80]],userData:{role:'busbar'}})
  const tee = new Img({uuid:'tee',userData:{ellipseData:[{x:6,y:6}],junction:true}})
  const breaker = new Img({uuid:'qf',userData:{ellipseData:[{x:5,y:0},{x:5,y:40}]}})
  const start = wire('lead',tap(.25),port('tee'))
  const edge = wire('a',port('tee'),port('qf'))
  const dead = wire('open',port('tee'))
  const other = wire('other',port('qf',1))
  const tail = wire('tail',tap(.4,1),port('qf'))
  const hidden = new Group({visible:false,rotate:1.2})
  hidden.add(tail)
  root.add(bus,tee,breaker,start,edge,dead,other,hidden,wire('cross'),wire('note',tap(.4),'','drawing'))
  return { root,bus,start,breaker,edge,tee,dead,other }
}
const ids = list => list.map(item=>item.uuid).sort()
test('explicit taps, nested wires, tees, shared pins and cycles connect once and stop at the breaker terminal',()=>{
  const { root,bus,start,breaker,edge,tee,dead,other } = fixture()
  const before = root.toJSON()
  for (const item of [bus,start,breaker,edge,tee,dead]) {
    const result=traceCircuit(root,item,0)
    assert.deepEqual(ids(result.wires),['a','lead','open','tail'])
    assert.deepEqual(result.busbars,[bus])
    assert.deepEqual(result.ports.map(p=>p.target.uuid+'-'+p.portIndex).sort(),['qf-0','tee-0'])
    assert.deepEqual(result.open,[{wire:dead,side:'end'}])
  }
  assert.deepEqual(traceCircuit(root,breaker,1).wires,[other])
  assert.deepEqual(ids(traceCircuit(root,root.getObjectById('cross')).wires),['cross'])
  assert.deepEqual(traceCircuit(root,root.getObjectById('note')).wires,[])
  assert.deepEqual(root.toJSON(),before)
})
test('broken and wrong-kind references become open ends instead of joining unrelated nets',()=>{
  const {root,bus,other} = fixture()
  const invalid = wire('broken',port('qf',10),port('bus'))
  const dangling = wire('invalid',tap(.1,99),port('missing'))
  root.add(invalid,dangling)
  for (const item of [invalid,dangling]) {
    const trace = traceCircuit(root,item)
    assert.deepEqual(trace.wires,[item])
    assert.deepEqual(trace.open.map(end=>end.side),['start','end'])
    assert.deepEqual(trace.ports,[])
  }
  other.userData.connections.end=tap(.9,1)
  assert.equal(traceCircuit(root,bus).wires.length,5)
  assert.equal(traceCircuit(root,bus).ports.filter(pin=>pin.target.uuid==='qf').length,2)
})
test('a long ring can be traced without recursive calls per wire',()=>{
  const root=new Group()
  const nodes=[]
  const count=3000
  for(let n=0;n<count;n++) {
    nodes.push(new Img({uuid:'t'+n,userData:{ellipseData:[{x:0,y:0}],junction:true}}),
      wire('w'+n,port('t'+n),port('t'+(n+1)%count)))
  }
  root.add(...nodes)
  const result=traceCircuit(root,nodes[0])
  assert.equal(result.wires.length,count)
  assert.equal(result.ports.length,count)
  assert.equal(result.open.length,0)
})

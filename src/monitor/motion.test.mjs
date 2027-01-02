import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'

let vite, canvas, model, motion, paint, normalizeDocument, Presentation
before(async () => {
  globalThis.Image = class {}
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
  vite = await createServer({ configFile:false, logLevel:'silent', appType:'custom',
    resolve:{ alias:{'@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@':path.resolve('src')} },server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true} })
  const load = name => vite.ssrLoadModule('/src/monitor/'+name+'.ts')
  canvas = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  model = await load('model')
  ;({ normalizeDocument } = await load('document'))
  ;({ Presentation } = await load('preview/presentation'))
  motion = await load('motion')
  paint = await load('preview/flow')
})
after(() => vite?.close())

const sample = (value,quality='good') => ({value,quality,ts:100})
function source() {
  const project = model.emptyProject()
  project.entities.push({id:'cab',name:'储能',code:'ESS',kind:'储能',voltage:'10 kV',location:''})
  const point = model.createPoint('cab','sim',{name:'有功',id:'p',key:'p'})
  project.points.push(point)
  return {project,point}
}
test('old styles round-trip unchanged and only allow relevant named animation variants',()=>{
  const { project, point } = source()
  const read = (effect,params) => normalizeDocument({schemaVersion:2, project, children:[
    {name:'线路',tag:'Line',uuid:'w',points:[[0,0],[12,0]], userData:{role:'wire',bindings:[model.createBinding(point.id,effect,params)]}}
  ]}).children[0].userData.bindings[0]
  assert.deepEqual(read('flow'),model.createBinding(point.id,'flow'))
  for (const [effect,variant] of [['flow','arrows'],['flow','particles'],['rotate','swing'],['blink','ripple'],['blink','breathe']])
    assert.equal(read(effect,{variant}).variant,variant)
  for(const params of [{variant:'swing'},{variant:'__proto__'},{variant:null},{followSign:1}])
    assert.throws(()=>read('flow',params),/动效|流向/)
  assert.throws(()=>read('color',{followSign:true}),/流向/)
  assert.throws(()=>read('blink',{variant:'arrows'}),/动效/)
  assert.equal(read('flow',{followSign:true,when:'always'}).followSign,true)
})
test('signed flow stops at zero or bad quality, reverses on negative samples, and honors reverse',()=>{
  const {point}=source()
  const rule=model.createBinding('p','flow',{when:'always',followSign:true,variant:'arrows'})
  for (const [value,dir] of [[25,1],[-25,-1],[0,0],[-0,0],[null,0]]) {
    const entry = sample(value)
    assert.equal(motion.flowDirection(rule,point,entry),dir)
    assert.equal(motion.flowDirection({...rule,reverse:true},point,entry),dir ? -dir:0)
  }
  assert.equal(motion.flowDirection(rule,point,sample(22,'stale')),0)
  assert.equal(motion.flowDirection({...rule,when:'above',threshold:2},point,sample(1)),0)
  assert.equal(motion.flowDirection({...rule,followSign:false},point,sample(0)),1)
  const line=new canvas.Line({points:[[0,0],[100,0]],userData:{bindings:[rule]}})
  const view=new Presentation(line,new Map([['p',point]]))
  for (const [entry,active] of [[sample(-12),true],[sample(0),false],[sample(12),true],[sample(-5,'offline'),false]]) {
    view.update({samples:{p:entry}})
    assert.equal(view.animated,active)
  }
})
test('displaying signed power can require a separate, good closed indication, also across devices', async () => {
  const { project, point } = source()
  project.entities.push({ ...project.entities[0], id:'qf', code:'QF01' })
  const status = model.createPoint('qf','sim',{ name:'分合位', type:'boolean', id:'closed', key:'state' })
  project.points.push(status)
  const rule = model.createBinding('p','flow',{ when:'always', followSign:true, variant:'arrows', closedPointId:'closed' })
  const config = { role:'wire', entityId:'cab', bindings:[rule] }
  const line = new canvas.Line({points:[[0,0],[0,120]],userData:config})
  const view = new Presentation(line,new Map([[point.id,point],[status.id,status]]))
  for (const [power, state, running] of [
    [-12, sample(true), true], [0, sample(true), false], [32, sample(false), false],
    [32, sample(true,'offline'), false], [-10, sample(true,'stale'), false],
    [32, sample(1), false], [12, undefined, false], [null,sample(true),false], [9,sample(true),true]
  ]) {
    view.update({samples:{p:sample(power),closed:state}})
    assert.equal(view.animated,running,JSON.stringify({ power,state }))
  }
  const read = patch => normalizeDocument({schemaVersion:2,project,children:[
    {uuid:'w',tag:'Line',name:'支路',points:[[0,0],[0,120]],userData:{...config,bindings:[{...rule,...patch}]}}
  ]})
  const doc = read({})
  const { inspectDrawing } = await vite.ssrLoadModule('/src/monitor/inspection.ts')
  const result = inspectDrawing(doc)
  assert.equal(result.used,2)
  assert.deepEqual(result.references.pointObjects.get('closed')[0].effects,['flow'])
  assert.deepEqual(result.refs.get('qf'),['w'])
  for (const patch of [{closedPointId:'p'},{closedPointId:'gone'},{closedPointId:null},
    {pointId:'closed',followSign:false},{effect:'color',followSign:undefined,variant:undefined}]) {
    assert.throws(()=>read(patch),/合位|开关/)
  }
})
test('flow markers follow elbows, skip duplicate vertices and stay bounded for oversized wires',()=>{
  const line=new canvas.Line({points:[[0,0],[60,0],[60,0],[60,120]]})
  function markers(t,dir) {
    const list=[]
    paint.eachMarker(line,t,dir,(...item)=>list.push(item))
    return list
  }
  const forward=markers(0.1,1), opposite=markers(0.1,-1)
  assert.ok(forward.some(([x,y,dx,dy])=>x>0 && x<60 && y===0 && dx===1 && dy===0))
  assert.ok(forward.some(([x,y,dx,dy])=>x===60 && y>0 && dx===0 && dy===1))
  assert.ok(opposite.every(([, ,dx,dy])=>dx===-1||dy===-1))
  assert.notDeepEqual(forward,markers(0.3,1))
  line.setPoints([[0,0],[0,0]])
  assert.deepEqual(markers(0,1),[])
  line.setPoints([[0,0],[1e9,1e9]])
  assert.ok(markers(3,1).length<=256)
  line.setPoints([[0,0],[1,0]])
  assert.equal(markers(0,1).length,1)
})
test('swing stays within the intended arc, returns to design angle for unavailable signals',()=>{
  const {point}=source()
  const rule=model.createBinding('p','rotate',{when:'always',variant:'swing'})
  const item=new canvas.Rect({width:50,height:15,rotate:0.2,userData:{bindings:[rule]}})
  item.computeBoundsBox()
  const view=new Presentation(item,new Map([['p',point]]))
  view.update({samples:{p:sample(3)}})
  const a=[]
  for(let t=0;t<7;t+=0.2){view.frame(t);a.push(item.rotate-0.2)}
  assert.ok(Math.max(...a)>0.48 && Math.max(...a)<=Math.PI/6)
  assert.ok(Math.min(...a)<-0.48 && Math.min(...a)>=-Math.PI/6)
  view.update({samples:{p:sample(3,'bad')}})
  view.frame(7)
  assert.equal(item.rotate,0.2)
})
test('quick commissioning adds isolated local points and cannot reuse a remote source by id or overwrite existing names',()=>{
  const {project}=source()
  project.entities[0].code='SIM01'
  project.sources[0]={...project.sources[0],kind:'ws',url:'ws://127.0.0.1:9/stream'}
  const before=structuredClone(project)
  const result=motion.addTrialPoint(project,{name:'储能变流器',userData:{}},'flow')
  assert.deepEqual(project,before)
  assert.equal(result.project.sources.length,2)
  assert.equal(result.project.sources.find(s=>s.id===result.point.sourceId).kind,'sim')
  assert.notEqual(result.point.sourceId,'sim')
  assert.equal(result.point.type,'number')
  assert.notEqual(result.project.entities.at(-1).code,'SIM01')
  const next=motion.addTrialPoint(result.project,{name:'QF',userData:{entityId:result.point.entityId}},'blink')
  assert.equal(next.project.entities.length,result.project.entities.length)
  assert.equal(next.project.sources.length,2)
  assert.equal(next.point.type,'boolean')
  assert.notEqual(next.point.key,result.point.key)
  normalizeDocument({schemaVersion:2,project:next.project,children:[]})
})

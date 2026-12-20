import test from 'node:test'
import assert from 'node:assert/strict'
import { command, move, turnFor, explanation } from '../src/conversation.js'
import { topicGroups } from '../src/guide.js'
import { nextAction, recentActivity } from '../src/workspaceGuide.js'

test('Hindi report clarification continues through the selected workflow across languages', async()=>{
  const first = await turnFor('Volunteer','मुझे रिपोर्ट बनानी है')
  const options = first.results[1].choices
  assert.equal(first.lang,1)
  assert.deepEqual(options.map(o=>o.topic),['report','propose','problem','distribution'])
  const start = await turnFor('Volunteer',options[1].question,options[1].topic)
  const next = move(start,command('आगे क्या?'))
  assert.equal(next.index,1)
  assert.equal(next.results[2].tab,'Report')
  assert.equal(next.results[0].topic,'propose')
  assert.equal(move(next,command('why')).index,1)
  assert.equal(move(next,command('pichhla')).index,0)
  assert.equal(start.index,0)
  assert.equal(move(start,'previous').note,'first')
  assert.equal(command('next mission approval'),undefined)
})

test('every guide step retains context, destination and translated explanation',async()=>{
  for(const role of ['Volunteer','Coordinator']) for(const {question,topic} of topicGroups(role).flatMap(g=>g.items)){
    const turn=await turnFor(role,question,topic)
    for(const [lang,result] of turn.results.entries()){
      assert.equal(result.topic,topic)
      assert.equal(result.tab,turn.results[0].tab)
      assert.equal(result.steps.length,turn.results[0].steps.length)
      result.steps.forEach((_,i)=>assert.ok(explanation(topic,i,lang)))
      assert.equal(move({...turn,index:result.steps.length-1},'next').note,'done')
    }
  }
})

test('planning distinguishes reviewed headcounts, request coverage, drafts and free stock',()=>{
  const request={requestedQuantity:30,outstandingQuantity:20,activeCoverageQuantity:3,uncoveredQuantity:17}
  const report={peopleLacking:20,verification:'Verified'}
  const go = extra=>nextAction({request,report,ready:true,free:7,...extra})[1]
  assert.equal(go({}),'section-plan')
  assert.equal(go({free:0}),'section-supplies')
  assert.equal(go({drafts:true}),'Missions')
  assert.equal(go({report:{...report,peopleLacking:30}}),'delivery-review')
  assert.equal(go({report:{...report,verification:'Unverified'}}),'section-situation')
  assert.equal(go({request:null}),'section-request')
  assert.equal(go({request:{...request,uncoveredQuantity:0}}),'Missions')
})

test('recent profile activity does not reorder or delete source history',()=>{
  const entries=[{at:1700000000000},{at:'2026-12-19T01:00:00Z'}]
  assert.deepEqual(recentActivity(entries,1),[entries[1]])
  assert.equal(entries[0].at,1700000000000)
  assert.equal(entries.length,2)
})

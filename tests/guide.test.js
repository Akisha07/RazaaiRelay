import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { answer, examples, limit } from '../src/guide.js'
import { destination, destinations, validatedTopic } from '../backend/helpTopics.mjs'
import { classifyGuide, readTopic } from '../backend/guideModel.mjs'

const staff = 'Coordinator'
const helper = 'Volunteer'

test('every example resolves to its intended topic and a real role tab', async () => {
  for (const [role, tabs] of [[staff, ['Sites', 'Field reports', 'Supplies', 'Missions']], [helper, ['Tasks', 'Report', 'History']]]) {
    const topics = Object.keys(destinations(role))
    for (const [i, question] of examples(role).entries()) {
      const result = await answer(role, question)
      assert.equal(result.topic, topics[i], question)
      assert.ok(tabs.includes(result.tab))
      assert.ok(result.steps.length >= 2)
    }
  }
})

test('Hindi, English and Hinglish route to the appropriate workspace and language', async () => {
  for (const [role, question, lang, topic] of [
    [helper, 'नई जगह की रिपोर्ट कैसे भेजूँ?', 1, 'propose'],
    [helper, 'Bag QR kaise scan karein?', 2, 'scan'],
    [helper, 'पिकअप कैसे क्लेम करें?', 1, 'claim'],
    [helper, 'How do I confirm distribution?', 0, 'distribution'],
    [staff, 'बिना स्टॉक के कंबल का अनुरोध कैसे बनाएँ?', 1, 'request'],
    [staff, 'Report approve kaise karu?', 2, 'review'],
    [staff, 'How can I split a free bag?', 0, 'repack'],
    [staff, 'स्टॉक कैसे दर्ज करें?', 1, 'stock'],
  ]) {
    const result = await answer(role, question)
    assert.equal(result.topic, topic, question)
    assert.equal(result.lang, lang)
  }
  assert.match((await answer(helper, 'claim remotely')).steps.join(' '), /No QR/)
  assert.match((await answer(staff, 'submit report')).steps.join(' '), /Submit newer observation/)
})

test('wrong roles, unsupported features, empty and long questions cannot navigate', async () => {
  for (const [role, q] of [[helper,'Approve mission'], [staff,'Claim pickup'], [helper,'Review report'],
    [helper,'receiver confirmation QR'], [staff, 'donor stock payment'], [staff,'weather'], ['guest','report'],
    [staff,'  '], [helper, 'scan'.padEnd(limit + 1)]]) {
    assert.equal((await answer(role, q)).tab, undefined)
  }
  assert.equal(destination(helper,'__proto__'), null)
  assert.equal(destination(staff,'constructor'), null)
})

test('only a single eligible topic can select local steps, never a URL or a write', async () => {
  for (const r of [{topic:'approve'}, {topic:'scan',url:'https://example.org'}, {topic:'claim', action:'POST'},
    {topic:'../admin'}, {topic:['claim']}, null]) assert.equal(validatedTopic(helper, r), null)
  const result = await answer(helper, 'help me', async () => ({ topic:'scan' }))
  assert.equal(result.tab, 'Tasks')
  assert.equal(result.source, 'AI-selected guide')
  const down = async () => { throw Error('offline') }
  assert.equal((await answer(helper,'scan QR', down)).source, 'Guided help')
  assert.equal((await answer(helper,'help me', down)).tab, undefined)
})

const response = text => ({stopReason:'end_turn', output:{message:{content:[{text}]}}})
test('server rejects role mismatch, invented commands, partial responses and extra blocks', () => {
  for (const result of [response('approve'), response('claim now'), response('{"topic":"claim"}'),
    {...response('scan'),stopReason:'max_tokens'}, { ...response('scan'),output:{message:{content:[{text:'scan'},{text:'claim'}]}} }]) {
    assert.equal(readTopic(helper, result), null)
  }
})

test('adapter fails closed without quota and sends one short classification request without records', async () => {
  const calls = []
  const client = { converse: async input => { calls.push(input); return response('claim') } }
  const args = { role:helper, question:'pickup help', client, records:['private'], consumeQuota: async () => true }
  for (const override of [{consumeQuota:async () => false}, {consumeQuota:null}, {question:'user@example.com'},
    {role:'admin'}, {question:'name 12345'}, {question:'x'.repeat(241)}]) {
    assert.equal(await classifyGuide({...args,...override}),null)
  }
  assert.equal(calls.length,0)
  assert.deepEqual(await classifyGuide(args),{topic:'claim'})
  assert.equal(calls.length,1)
  assert.equal(calls[0].inferenceConfig.maxTokens,12)
  assert.doesNotMatch(JSON.stringify(calls),/private/)
  assert.equal(await classifyGuide({...args, client:{converse:async()=>{throw Error('denied')}}}),null)
})

test('Sahaya guide preserves user-facing identity, accessibility labels and non-AI disclosure', () => {
  const ui = readFileSync(new URL('../src/AskRelay.jsx', import.meta.url), 'utf8')
  for (const text of [
    'aria-label="Open Sahaya"',
    '<h2 id="ask-title">Sahaya</h2>',
    'Your RazaaiRelay Guide',
    "Hi, I'm Sahaya! 👋 I can help you navigate RazaaiRelay. Ask me in English, हिंदी, or Hinglish.",
    'Guided help · {role} · No AI calls',
  ]) assert.ok(ui.includes(text), text)
  assert.doesNotMatch(ui, /Ask RazaaiRelay/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { answer, examples, limit, topicGroups } from '../src/guide.js'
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
  assert.match((await answer(staff, 'submit observation')).steps.join(' '), /Submit newer observation/)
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
  assert.equal((await answer(helper,'scan QR', down)).source, 'Step-by-step guidance')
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

test('Sahaya guide preserves user-facing identity, docked panel, grouped suggestions and non-AI disclosure', () => {
  const ui = readFileSync(new URL('../src/AskRelay.jsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/ask.css', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const pickups = readFileSync(new URL('../src/Pickups.jsx', import.meta.url), 'utf8')
  const aboutAndReadme = `${app}\n${readFileSync(new URL('../README.md', import.meta.url), 'utf8')}`
  for (const text of [
    "aria-label={open ? 'Close Sahaya' : 'Open Sahaya'}",
    '<aside',
    'id="sahaya-panel"',
    '<h2 id="sahaya-title">Sahaya</h2>',
    'Your RazaaiRelay Guide',
    'Ask Sahaya',
    'Need help? Ask Sahaya',
    "Hi, I&apos;m Sahaya! 👋 I can help you navigate RazaaiRelay. Ask me in English, हिंदी, or Hinglish.",
    'Step-by-step guidance · {role}',
    '/sahaya-mascot.png',
    'alt=""',
  ]) assert.ok(ui.includes(text), text)
  readFileSync(new URL('../public/sahaya-mascot.png', import.meta.url))
  assert.doesNotMatch(ui, /Ask RazaaiRelay|showModal\(/)
  assert.doesNotMatch(ui, /\bfetch\s*\(/)
  assert.ok(
    css.includes('position: fixed') &&
      css.includes('#root:has(.sahaya-panel)') &&
      css.includes('padding-right: 394px') &&
      !css.includes('padding-right: 164px') &&
      css.includes('@media (min-width: 960px)') &&
      css.includes('@media (max-width: 959px)'),
    'floating right-side launcher without closed gutter + docked panel + mobile sheet',
  )
  assert.ok(app.includes('<AskRelay key={sessionToken || session.role}') && pickups.includes('<AskRelay key={session.token || session.role}'))
  assert.match(aboutAndReadme, /no generative AI or Amazon Bedrock/i)
})

test('Pass B Sahaya multilingual guidance covers new topics, role filtering, ambiguity and unknown fallback', async () => {
  assert.deepEqual(
    topicGroups(staff).map(g => g.label),
    ['Reports', 'Requests and stock', 'Missions'],
  )
  assert.deepEqual(
    topicGroups(helper).map(g => g.label),
    ['Pickups and delivery', 'Reports and history'],
  )
  for (const [role, q, lang, topic, tab] of [
    [staff, 'How do I create a mission?', 0, 'plan', 'Sites'],
    [staff, 'Mission kaise banau?', 2, 'plan', 'Sites'],
    [staff, 'मिशन कैसे बनाऊँ?', 1, 'plan', 'Sites'],
    [staff, 'What is the difference between a report and a request?', 0, 'verified', 'Sites'],
    [staff, 'What does uncovered mean?', 0, 'uncovered', 'Sites'],
    [staff, 'Report approve kaise karu?', 2, 'review', 'Field reports'],
    [helper, 'How do I report a problem with a bag?', 0, 'problem', 'Tasks'],
    [helper, 'Arrival kaise mark karein?', 2, 'arrival', 'Tasks'],
    [helper, 'पिछली डिलीवरी कहाँ देखें?', 1, 'history', 'History'],
  ]) {
    const result = await answer(role, q)
    assert.equal(result.topic, topic, q)
    assert.equal(result.lang, lang, q)
    assert.equal(result.tab, tab, q)
    assert.ok(result.steps.length >= 2)
  }

  const ambigStaff = await answer(staff, 'How do I submit a report?')
  assert.equal(ambigStaff.ambiguous, true)
  assert.ok(ambigStaff.choices.some(c => c.topic === 'observe'))
  assert.ok(ambigStaff.choices.some(c => c.topic === 'review'))

  const unknownHelp = await answer(helper, 'Can Sahaya dispatch a truck for me?')
  assert.equal(unknownHelp.unknown, true)
  assert.equal(unknownHelp.tab, undefined)
  assert.ok(unknownHelp.suggestions.length >= 3)
  assert.doesNotMatch(unknownHelp.steps.join(' '), /sent to your team|updated|dispatched/i)
})

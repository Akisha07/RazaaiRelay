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
    "aria-label={open ? t('close') : t('launcher')}",
    '<aside',
    'id="sahaya-panel"',
    '<h2 id="sahaya-title">Sahaya</h2>',
    "t('title')", "t('tip')", "t('welcome')", "t('source')",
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

import { listen, recognitionAPI } from '../src/speech.js'
import { words } from '../src/sahayaText.js'

for (const lang of [0,1,2]) test('localized questions, ambiguity, manual override and guidance '+lang, async () => {
  for (const role of [staff,helper]) {
    const items = topicGroups(role,lang).flatMap(g => g.items)
    assert.deepEqual(items.map(i=>i.topic).sort(),Object.keys(destinations(role)).sort())
    for (const {topic,question} of items) {
      const result = await answer(role,question)
      assert.equal(result.topic,topic,question)
      assert.equal(result.lang,lang,question)
      assert.equal(result.tab,destination(role,topic))
    }
    const ambiguous = await answer(role,['report','रिपोर्ट के बारे में बताओ','Report kaise bheju?'][lang])
    assert.equal(ambiguous.lang,lang)
    assert.ok(ambiguous.choices?.length,role)
    const unknown = await answer(role,'???',undefined,lang)
    for (const choice of [...ambiguous.choices,...unknown.suggestions]) assert.deepEqual(choice,items.find(i=>i.topic===choice.topic))
    assert.equal(unknown.lang,lang)
    assert.equal((await answer(role,'',undefined,lang)).error,words.empty[lang])
    const other = role === staff ? helper : staff
    const blocked = topicGroups(other, lang).flatMap(g=>g.items).find(i=>i.topic===(role===staff?'scan':'review'))
    const restricted = await answer(role,blocked.question)
    assert.ok(restricted.restricted)
    assert.equal(restricted.lang,lang)
    assert.equal(restricted.tab,undefined)
    assert.equal((await answer(role,'x'.repeat(limit+1),undefined,lang)).error,words.empty[lang])
    assert.equal((await answer(role,items[0].question,undefined,(lang+1)%3)).lang,(lang+1)%3)
  }
})

test('speech support, final review, permission, stop and close',()=>{
  let mic, status, text
  class Fake {
    start(){ mic=this }
    stop(){ this.onend() }
    abort(){ this.aborted=true }
  }
  const start=lang=>listen(recognitionAPI({webkitSpeechRecognition:Fake}),lang,s=>status=s,t=>text=t)
  listen(recognitionAPI({}),0,s=>status=s)
  assert.equal(status,'unavailable')
  const first=start(0)
  assert.equal(mic.lang,'en-IN')
  mic.onresult({results:[[{transcript:'partial'}]]})
  assert.equal(text,undefined)
  mic.onresult({results:[{isFinal:true,0:{transcript:'review'}}]})
  assert.equal(text,'review')
  first.stop()
  assert.equal(status,'stopped')
  start(1)
  assert.equal(mic.lang,'hi-IN')
  mic.onerror({error:'not-allowed'})
  mic.onend()
  assert.equal(status,'denied')
  start(0)
  mic.onerror({error:'network'})
  assert.equal(status,'offlineVoice')
  start(1)
  mic.onerror({error:'no-speech'})
  assert.equal(status,'silent')
  const last=start(2)
  assert.equal(mic.lang,'hi-IN')
  last.abort()
  assert.ok(mic.aborted)
})

test('speech stop exits listening synchronously even when onend never fires and blocks rapid Start-Stop-Start stale callbacks', () => {
  const instances = []
  let status = ''
  const transcripts = []
  class HangingMic {
    start() { instances.push(this); this.onstart() }
    stop() { this.stopCalled = true /* Intentionally omit calling onend() to simulate hung browser API */ }
    abort() { throw Error('already ended') }
  }
  const first = listen(HangingMic, 1, s => { status = s }, t => transcripts.push(t))
  assert.equal(status, 'listening')
  first.stop()
  assert.equal(status, 'stopped')
  assert.equal(instances[0].stopCalled, true)
  // Late events from the stopped instance must be ignored
  instances[0].onresult?.({ results: [{ isFinal: true, 0: { transcript: 'late' } }] })
  instances[0].onerror?.({ error: 'no-speech' })
  instances[0].onend?.()
  assert.deepEqual(transcripts, [])
  assert.equal(status, 'stopped')

  // Rapid Start -> Stop -> Start -> no-speech
  const second = listen(HangingMic, 0, s => { status = s }, t => transcripts.push(t))
  assert.equal(status, 'listening')
  instances[1].onnomatch?.()
  assert.equal(status, 'speechError')
  second.abort() // must not throw even when mic.abort throws
})

test('Priority 3 ambiguous report prompts resolve with localized choices for Coordinator and Volunteer', async () => {
  for (const [role, q, lang] of [
    [staff, 'रिपोर्ट कैसे भेजें?', 1],
    [staff, 'Report kaise bheju?', 2],
    [staff, 'How do I submit a report?', 0],
    [helper, 'रिपोर्ट कैसे भेजें?', 1],
    [helper, 'Report kaise bheju?', 2],
    [helper, 'How do I submit a report?', 0],
  ]) {
    const res = await answer(role, q)
    assert.equal(res.ambiguous, true, q)
    assert.equal(res.lang, lang, q)
    assert.ok(res.choices.length >= 3, q)
    const follow = await answer(role, res.choices[0].question)
    assert.equal(follow.lang, lang, res.choices[0].question)
    assert.ok(follow.tab)
  }
  assert.equal(words.copyNote.length, 3)
  assert.match(words.copied[0], /Nothing was sent/)
})

test('voice waits for browser start and ignores late start and duplicate final callbacks', () => {
  let mic
  const states = []
  const texts = []
  class Recognition {
    start() { mic = this }
    abort() {}
    stop() {}
  }
  const begin = () => listen(Recognition,0,status=>states.push(status),value=>texts.push(value))
  const first = begin()
  assert.deepEqual(states,['starting'])
  first.stop()
  mic.onstart()
  assert.equal(states.at(-1),'stopped')
  begin()
  mic.onstart()
  assert.equal(states.at(-1),'listening')
  const result = {results:[{isFinal:true,0:{transcript:'review only'}}]}
  mic.onresult(result)
  mic.onresult(result)
  mic.onend()
  assert.deepEqual(texts,['review only'])
  assert.equal(states.at(-1),'stopped')
  begin()
  mic.onerror({error:'audio-capture'})
  mic.onend()
  assert.equal(states.at(-1),'noMic')
})

test('Priority 4 Hindi closed-pickup question and short voice fragments fail closed honestly without unrelated pickup steps', async () => {
  const closedQ = await answer(helper, 'अगर पिकअप की जगह बंद मिले, तो मुझे क्या करना चाहिए?')
  assert.equal(closedQ.unknown, true)
  assert.equal(closedQ.topic, undefined)
  assert.equal(closedQ.tab, undefined)
  assert.equal(closedQ.lang, 1)
  assert.match(closedQ.steps[0], /माफ़ कीजिए/)

  const barePickup = await answer(helper, 'पिकअप')
  assert.equal(barePickup.unknown, true)
  assert.equal(barePickup.topic, undefined)

  const partialVoiceHi = await answer(helper, 'पिकअप की जगह', undefined, null, { fromVoice: true })
  assert.equal(partialVoiceHi.unknown, true)
  assert.match(partialVoiceHi.steps[0], /मैं पूरा सवाल समझ नहीं पाई/)

  const partialVoiceEn = await answer(helper, 'pickup closed', undefined, 0, { fromVoice: true })
  assert.equal(partialVoiceEn.unknown, true)
  assert.match(partialVoiceEn.steps[0], /couldn't understand the full question/i)

  // P1 Sahaya partial handoff never gives irreversible full-handoff steps; directs to coordinator
  for (const [q, lang] of [
    ['Only distributed half the blankets, what do I do with remaining blankets?', 0],
    ['आधे कंबल बाँटे और कुछ कंबल बचे हैं, वापस कैसे करें?', 1],
    ['Kuch kambal bach gaye, aadhe baante hain', 2],
  ]) {
    const partial = await answer(helper, q)
    assert.equal(partial.unknown, true, q)
    assert.equal(partial.tab, undefined, q)
    assert.equal(partial.lang, lang, q)
  }

  // P1 Short mic fragments "QR" and "GPS" clarify instead of guessing one tutorial
  const qrShortVol = await answer(helper, 'QR', undefined, 0, { fromVoice: true })
  assert.equal(qrShortVol.ambiguous, true)
  assert.deepEqual(qrShortVol.choices.map(c => c.topic), ['scan', 'arrival'])
  const gpsShortVol = await answer(helper, 'GPS', undefined, 0, { fromVoice: true })
  assert.equal(gpsShortVol.ambiguous, true)
  assert.deepEqual(gpsShortVol.choices.map(c => c.topic), ['arrival', 'problem'])
})

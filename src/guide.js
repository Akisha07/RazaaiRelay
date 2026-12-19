import { destination, destinations, validatedTopic } from '../backend/helpTopics.mjs'

// Keep on-screen labels verbatim across languages. Each line is one step.
const guides = {
  report: [
    'How do I submit a field report?',
    'Choose Existing relief site and select the site.|Enter the group count and shelter exposure. Ages are optional.|Choose Save field report. A coordinator reviews it.',
    'Existing relief site में जगह चुनें।|लोगों की संख्या और आश्रय की स्थिति भरें। उम्र वैकल्पिक है।|Save field report दबाएँ। समन्वयक इसकी समीक्षा करेंगे।',
    'Existing relief site mein site chunein.|Count aur shelter exposure bharein. Ages optional hain.|Save field report dabayein. Coordinator review karega.',
  ],
  observe: [
    'How do I submit a field report?',
    'Open the site and find Field observations.|Choose Submit newer observation. Enter the count and exposure.|Choose Save field report. Review it separately.',
    'जगह खोलकर Field observations देखें।|Submit newer observation चुनें। संख्या और आश्रय की स्थिति भरें।|Save field report दबाएँ। अलग से समीक्षा करें।',
    'Site mein Field observations kholein.|Submit newer observation mein count aur exposure bharein.|Save field report dabayein. Review alag se karein.',
  ],
  propose: [
    'Nayi location kaise report karun?',
    'Choose Report a new location. Enter a public landmark and city.|Tap the map or enter coordinates. Add need and exposure.|Choose Submit pending proposal. A coordinator must approve the site first.',
    'Report a new location में सार्वजनिक जगह और शहर भरें।|नक्शे पर जगह चुनें या निर्देशांक दें। ज़रूरत और आश्रय की स्थिति भरें।|Submit pending proposal दबाएँ। पहले समन्वयक की मंज़ूरी चाहिए।',
    'Report a new location mein public landmark aur city bharein.|Map par pin lagayein ya coordinates daalein. Need aur exposure bharein.|Submit pending proposal dabayein. Pehle coordinator approval chahiye.',
  ],
  review: [
    'रिपोर्ट कैसे मंज़ूर करूँ?',
    'For a proposed location, review the pin and reason before Approve relief site.|Open Review report. Check the source, time and count. Enter a decision reason.|Choose Approve for planning or Reject report. Update the blanket request separately.',
    'नई जगह के लिए पिन जाँचें और कारण लिखकर Approve relief site चुनें।|Review report में स्रोत, समय और संख्या जाँचें। कारण लिखें।|Approve for planning या Reject report चुनें। कंबल का अनुरोध अलग से बदलें।',
    'Nayi site ka pin check karke reason dein, phir Approve relief site.|Review report mein source, time aur count check karein. Reason likhein.|Approve for planning ya Reject report chunein. Request alag se update karein.',
  ],
  request: [
    'Stock nahi hai, request kaise banau?',
    'Open the site and find Blanket request. No free bags are required.|Use the verified report or enter a count and choose Create blanket request.|For an existing request, review the proposed change and custody before approving a revision.',
    'जगह पर Blanket request खोलें। खाली बैग होना ज़रूरी नहीं है।|सत्यापित रिपोर्ट इस्तेमाल करें या संख्या भरकर Create blanket request दबाएँ।|पुराने अनुरोध में बदलाव से पहले प्रस्ताव और बैग किसके पास हैं, यह जाँचें।',
    'Site mein Blanket request kholein. Free stock zaroori nahi hai.|Verified report use karein ya count bharke Create blanket request dabayein.|Existing request revise karne se pehle change aur bag custody check karein.',
  ],
  stock: [
    'How do I register stock?',
    'Expand Setup · Locations and stock and choose Receive stock.|Choose the city and collection point. Enter blankets per physical bag, separated by commas.|Check the quantities and choose Record bags.',
    'Setup · Locations and stock में Receive stock खोलें।|शहर और केंद्र चुनें। हर बैग में कंबलों की संख्या कॉमा से अलग लिखें।|संख्या जाँचकर Record bags दबाएँ।',
    'Setup · Locations and stock mein Receive stock chunein.|City aur collection point chunein. Har bag ka count comma se alag likhein.|Count check karke Record bags dabayein.',
  ],
  repack: [
    'Bag ko split kaise karun?',
    'Open the site → Plan a mission. Enter Blankets to allocate.|If Review repack appears, check the proposed split of a free bag. Prepare both bags at the hub.|Confirm repack retires the old QR. Attach both new labels. Reserve separately.',
    'जगह में Plan a mission खोलें। Blankets to allocate भरें।|Review repack दिखे तो खाली स्टॉक के बैग का बँटवारा जाँचें। केंद्र पर दोनों बैग तैयार करें।|Confirm repack से पुराना QR बंद होगा। नए लेबल लगाएँ। आरक्षण अलग है।',
    'Site mein Plan a mission kholein. Blankets to allocate bharein.|Review repack dikhe toh free bag ka split check karein. Hub par dono bags banayein.|Confirm repack se purana QR retire hoga. Naye labels lagayein. Reserve alag se karein.',
  ],
  plan: [
    'How do I plan a mission?',
    'Open a site with uncovered demand → Plan a mission.|Check quantities and select free bags. Create draft mission reserves them.|Review the draft in Missions. Approve mission makes pickups available.',
    'जहाँ ज़रूरत बाकी है वहाँ Plan a mission खोलें।|संख्या जाँचकर उपलब्ध बैग चुनें। Create draft mission से बैग आरक्षित होंगे।|Missions में जाँचें। Approve mission के बाद स्वयंसेवक बैग चुन सकते हैं।',
    'Uncovered need wali site mein Plan a mission kholein.|Quantity check karke free bags chunein. Create draft mission unhe reserve karta hai.|Missions mein check karein. Approve mission ke baad pickup available hoga.',
  ],
  approve: [
    'How do I approve a mission?',
    'Find the draft in Missions.|Check the destination, bags and quantity before choosing Approve mission.',
    'Missions में ड्राफ्ट खोजें।|Approve mission से पहले जगह, बैग और संख्या जाँचें।',
    'Missions mein draft dekhein.|Approve mission se pehle destination, bags aur quantity check karein.',
  ],
  supplies: [
    'Where can I see inventory?',
    'Open Supplies and check the city filter.|Separate shared free bags from reserved, collected and distributed stock.',
    'Supplies में शहर का फ़िल्टर देखें।|साझा उपलब्ध स्टॉक, आरक्षित, उठाए और बाँटे गए बैग अलग देखें।',
    'Supplies mein city filter dekhein.|Shared free, reserved, collected aur distributed bags alag dekhein.',
  ],
  claim: [
    'Pickup कैसे क्लेम करूँ?',
    'In Available Pickups, check the destination and quantity.|Choose Claim pickup remotely. No QR is needed to claim.|Find the bag in My Pickups. Scan only at collection.',
    'Available Pickups में जगह और संख्या जाँचें।|दूर से Claim pickup दबाएँ। अभी QR की ज़रूरत नहीं है।|My Pickups में बैग देखें। लेते समय ही स्कैन करें।',
    'Available Pickups mein destination aur quantity dekhein.|Claim pickup door se kar sakte hain. Abhi QR nahi chahiye.|My Pickups mein bag dekhein. Collection par scan karein.',
  ],
  scan: [
    'How do I scan a bag QR?',
    'Claim the pickup first. At the hub, open My Pickups.|Choose Scan bag QR or Enter printed bag ID manually.|Check the bag and destination. Use Confirm collection only after taking the bag.',
    'पहले पिकअप क्लेम करें। केंद्र पर My Pickups खोलें।|Scan bag QR या Enter printed bag ID manually चुनें।|बैग और जगह जाँचें। बैग लेने के बाद ही Confirm collection दबाएँ।',
    'Pehle pickup claim karein. Hub par My Pickups kholein.|Scan bag QR ya Enter printed bag ID manually chunein.|Bag aur destination check karein. Bag lene ke baad hi Confirm collection dabayein.',
  ],
  arrival: [
    'GPS se arrival kaise karun?',
    'After collection, open My Pickups at the destination.|Choose Verify arrival at destination for one location check, or Report arrival manually.|Only the arrival QR expires after five minutes. Distribution is a separate report.',
    'बैग लेने के बाद गंतव्य पर My Pickups खोलें।|एक बार लोकेशन जाँचने के लिए Verify arrival at destination या बिना GPS के Report arrival manually चुनें।|पाँच मिनट बाद सिर्फ़ QR समाप्त होता है। वितरण अलग से दर्ज करें।',
    'Collection ke baad destination par My Pickups kholein.|Ek GPS check ke liye Verify arrival at destination ya Report arrival manually chunein.|Sirf arrival QR paanch minute mein expire hota hai. Distribution alag report karein.',
  ],
  distribution: [
    'वितरण कैसे दर्ज करूँ?',
    'Record arrival in My Pickups and distribute all blankets in the bag.|Choose Report handoff completed. Check the quantity and destination before Confirm handoff. This is irreversible.|Check History. This is a volunteer report, without independent receipt verification.',
    'My Pickups में आगमन दर्ज करें और बैग के सभी कंबल बाँटें।|Report handoff completed चुनें। Confirm handoff से पहले जगह और संख्या जाँचें। इसे वापस नहीं ले सकते।|History देखें। यह स्वयंसेवक की रिपोर्ट है, स्वतंत्र पुष्टि नहीं।',
    'My Pickups mein arrival record karein aur saare blankets baantein.|Report handoff completed dabayein. Confirm handoff se pehle quantity aur jagah check karein. Undo nahi hoga.|History dekhein. Yeh volunteer report hai, independent receipt nahi.',
  ],
  history: [
    'Where are completed pickups?',
    'Open History.|Find the reported handoff by date and bag code.',
    'History खोलें।|तारीख और बैग कोड से वितरण रिपोर्ट खोजें।',
    'History kholein.|Date aur bag code se handoff dekhein.',
  ],
}

export const limit = 240
export const examples = role => Object.keys(destinations(role)).map(id => guides[id][0])

function unsupported(q) {
  return /donat|donor|payment|receiver|beneficiary confirmation|otp|password|delete|refund|chatbot|hack|ignore previous|https?:|दान|पैसे|पासवर्ड|सदस्यता|subscribe|cancel mission|remove|reset|edit profile|weather|forecast|receip[t] confirmation/.test(q)
}

function match(q) {
  if (/history|इतिहास|completed pickups/.test(q)) return 'history'
  if (/re[ -]?pack|split|रीपैक|दो बैग|बैग.*(बाँट|बांट|विभाज)/.test(q)) return 'repack'
  if (/mission|मिशन/.test(q) && /approv|मंजू|मंज़ू|स्वीक/.test(q)) return 'approve'
  if (/review|approv|reject|verif|manzoor|manjur|स्वीक|सत्याप|रिपोर्ट.*जाँच|मंज़?ूर|समीक्षा|अस्वीक/.test(q) && /report|रिपोर्ट|site|location|जगह|स्थान/.test(q)) return 'review'
  if (/propos|new (relief )?(site|location|place)|na[yi]+[ia]? (relief )?(site|location|jagah)|(?:नई|नया|नयी|नए).*(स्थान|जगह|लोकेशन|साइट)/.test(q)) return 'propose'
  if (/hand[ -]?off|distribut|delivery report|deliver(ed|y complete)|vitran|baant|बाँट|बांट|वितरण|हैंडऑफ/.test(q)) return 'distribution'
  if (/gps|जीपीएस|arriv|अराइवल|pahunch|आगमन|पहुँच|पहुंच|गंतव्य/.test(q)) return 'arrival'
  if (/claim|क्लेम|दावा/.test(q)) return 'claim'
  if (/scan|\bqr\b|collect.*bag|bag id|स्कैन|क्यूआर|संग्रह/.test(q)) return 'scan'
  if (/request|demand|kambal.*chahiye|कंबल.*चाहिए|अनुरोध|मांग|माँग|रिक्वेस्ट|without stock|stock nahi|बिना स्टॉक/.test(q)) return 'request'
  if (/report|observ|रिपोर्ट|अवलोकन|रपट/.test(q)) return 'report'
  if (/mission|plan delivery|delivery plan|allocat|असाइन|मिशन|योजना/.test(q)) return 'plan'
  if (/stock|inventory|supplies|स्टॉक|भंडार/.test(q)) return /register|add|receive|record|entry|darj|jama|upload|चढ़|प्राप्त|दर्ज|जोड़|जमा|daal|jod/.test(q) ? 'stock' : 'supplies'
  if (/pickup|पिकअप/.test(q)) return 'claim'
  return null
}

export async function answer(role, input, classify) {
  const q = input.trim().normalize('NFC').toLowerCase()
  const lang = /[\u0900-\u097f]/.test(q) ? 1 : /\b(kaise|kese|kya|kahan|kaha|karu[nm]?|kare[n]?|hai|nahi|mera|mujhe|ko|se|mein|nayi|bina)\b/.test(q) ? 2 : 0
  const fallback = [
    'I can guide you through the listed workflows. Try an example. I cannot perform actions.',
    'मैं केवल दिए गए कामों के चरण बता सकता हूँ। एक उदाहरण चुनें। मैं कोई बदलाव नहीं कर सकता।',
    'Main sirf listed workflows ke steps bata sakta hoon. Example chunein. Main changes nahi kar sakta.',
  ][lang]
  if (!q || input.length > limit) return { error: 'Enter a question of 1–240 characters.' }
  if (unsupported(q) || !Object.keys(destinations(role)).length) return { source: 'Guided help', lang, steps: [fallback] }
  let topic = match(q)
  let source = 'Guided help'
  if (!topic && classify) {
    try {
      topic = validatedTopic(role, await classify(q))
      if (topic) source = 'AI-selected guide'
    } catch { source = 'Guided help · AI unavailable' }
  }
  if (!topic) return { source, steps: [fallback], lang }
  const tab = destination(role, topic)
  if (!tab) {
    const other = destination('Coordinator', topic) ? 'Coordinator' : 'Volunteer'
    return { source, lang, steps: [[
      'This workflow requires the ' + other + ' workspace.',
      'यह काम ' + other + ' स्क्रीन पर उपलब्ध है।',
      'Yeh kaam ' + other + ' workspace mein hai.',
    ][lang]] }
  }
  const key = topic === 'report' && role === 'Coordinator' ? 'observe' : topic
  return { topic, tab, source, lang, steps: guides[key][lang + 1].split('|') }
}

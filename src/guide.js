import { words, labels } from './sahayaText.js'
import { destination, destinations, validatedTopic } from '../backend/helpTopics.mjs'

// Keep on-screen labels verbatim across languages. Each entry is:
// [examplePrompt, englishSteps, hindiSteps, hinglishSteps]
// Steps are separated by "|". Never mix explanatory languages within a reply.
const guides = {
  change: ['How do I revise changed demand?',
    'Open the site → Update blanket request. Compare people reported with blankets awaiting handoff.|Review protected bags and whole unclaimed missions before deciding. A revision does not book replacements.',
    'स्थल पर Update blanket request खोलें। लोगों की संख्या और बाँटने के लिए बाकी कंबलों की तुलना करें।|फ़ैसले से पहले सुरक्षित बैग और पूरे बिना दावे वाले मिशन जाँचें। नए बैग अलग से आरक्षित करें।',
    'Site par Update blanket request kholein. Logon ki ginti aur pending blankets dekhein.|Protected bags aur poore unclaimed missions check karein. Replacement bags alag se reserve karein.'],
  custody: ['Which bags are protected?',
    'Open mission details to check who holds each bag.|Only whole unclaimed missions can be cancelled. A volunteer can release a claim only before collection.',
    'मिशन का विवरण खोलकर देखें कि बैग किसके पास है।|सिर्फ़ पूरा बिना दावे वाला मिशन रद्द हो सकता है। स्वयंसेवक बैग लेने से पहले ही दावा छोड़ सकते हैं।',
    'Mission details mein dekhein bag kiske paas hai.|Sirf poora unclaimed mission cancel ho sakta hai. Volunteer collection se pehle hi claim chhod sakta hai.'],
  labels: ['How do I print bag QR labels?',
    'Open Missions → Package labels.|Check bag codes and choose Print labels. After repacking, attach the matching new label to each new physical package.',
    'Missions में Package labels खोलें।|बैग के कोड जाँचकर Print labels दबाएँ। दोबारा पैक करने पर हर नए भौतिक बैग पर उसका अलग नया लेबल लगाएँ।',
    'Missions mein Package labels kholein.|Bag codes check karke Print labels dabayein. Repack ke baad har naye physical bag par uska alag naya label lagayein.'],
  available: ['Where are available pickups?',
    'Open Tasks → Available Pickups.|Check the hub, destination and quantity before claiming.',
    'Tasks में Available Pickups देखें।|दावा करने से पहले केंद्र, गंतव्य और संख्या जाँचें।',
    'Tasks mein Available Pickups dekhein.|Claim se pehle hub, destination aur quantity check karein.'],
  collection: ['How do I confirm collection?',
    'At the hub, open My Pickups and match the claimed bag by QR or printed ID.|Use Confirm collection only after taking it. Arrival and handoff are separate.',
    'केंद्र पर My Pickups खोलें और अपने बैग का क्यूआर या छपा कोड मिलाएँ।|बैग लेने पर ही Confirm collection दबाएँ। आगमन और वितरण अलग दर्ज करें।',
    'Hub par My Pickups mein claimed bag ka QR ya printed ID milayein.|Bag lene ke baad hi Confirm collection dabayein. Arrival aur handoff alag hain.'],
  report: [
    'How do I report need at an existing site?',
    'Open Report and choose Existing relief site.|Select the relief site, enter people lacking blankets and shelter exposure (ages are optional).|Choose Save field report. Saving submits an unverified report for coordinator review.',
    'Report खोलें और Existing relief site चुनें।|राहत स्थल चुनें, कंबल की कमी वाले लोगों की संख्या और आश्रय की स्थिति भरें (उम्र वैकल्पिक है)।|Save field report चुनें। इससे समन्वयक समीक्षा के लिए असत्यापित रिपोर्ट दर्ज होती है।',
    'Report kholein aur Existing relief site chunein.|Site select karein, logon ki sankhya aur shelter exposure bharein (ages optional hain).|Save field report chunein. Isse coordinator review ke liye unverified report save hoti hai.',
  ],
  observe: [
    'How do I submit a field observation?',
    'Open a site in Sites and scroll to 1. Field observations.|Choose Submit newer observation, then enter people lacking blankets and shelter exposure.|Choose Save field report. Submitting an observation does not change requests or reserve bags.',
    'Sites में कोई जगह खोलें और 1. Field observations पर जाएँ।|Submit newer observation चुनें, फिर लोगों की संख्या और आश्रय की स्थिति भरें।|Save field report चुनें। रिपोर्ट जोड़ने से अनुरोध या बैग अपने-आप नहीं बदलते।',
    'Sites mein site kholein aur 1. Field observations par jaayein.|Submit newer observation chunein, phir logon ki sankhya aur shelter exposure bharein.|Save field report chunein. Observation save karne se request ya bags khud nahi badalte.',
  ],
  propose: [
    'How do I propose a new relief site?',
    'Open Report and choose Report a new location.|Enter a public landmark and city, tap the map or enter coordinates, and add count and exposure.|Choose Submit pending proposal. A coordinator must approve the location before anyone can assign stock.',
    'Report खोलें और Report a new location चुनें।|सार्वजनिक स्थान का नाम और शहर लिखें, नक्शे पर चुनें या निर्देशांक भरें, और संख्या व आश्रय जोड़ें।|Submit pending proposal चुनें। स्टॉक जोड़ने से पहले समन्वयक की मंज़ूरी ज़रूरी है।',
    'Report kholein aur Report a new location chunein.|Public landmark aur city bharein, map par tap karein ya coordinates daalein, aur count aur exposure dein.|Submit pending proposal chunein. Stock assign karne se pehle coordinator approval zaroori hai.',
  ],
  review: [
    'How do I approve or reject field reports?',
    'Open Field reports to inspect pending new locations and unverified site reports.|For a new location, check the pin and enter a decision reason before Approve relief site or Reject proposal.|For a site report, open Review report, enter a reason, and choose Approve for planning or Reject report.',
    'लंबित नई जगहें और असत्यापित रिपोर्ट देखने के लिए Field reports खोलें।|नई जगह के लिए पिन जाँचें और कारण लिखकर Approve relief site या Reject proposal चुनें।|साइट रिपोर्ट के लिए Review report खोलें, कारण लिखें, और Approve for planning या Reject report चुनें।',
    'Pending nayi jagah aur unverified reports dekhne ke liye Field reports kholein.|Nayi jagah ke liye pin check karein aur reason likhkar Approve relief site ya Reject proposal chunein.|Site report ke liye Review report kholein, reason likhein, aur Approve for planning ya Reject report chunein.',
  ],
  verified: [
    'What does a verified observation mean?',
    'In Sites, open a site and inspect 1. Field observations alongside 3. Blanket request.|Unverified reports await review. Verified reports have coordinator approval for planning. Check freshness separately. Neither confirms receipt.|People counted and blankets requested are kept distinct; review or update the blanket target in 4. Update blanket request.',
    'Sites में जगह खोलकर 1. Field observations और 3. Blanket request साथ देखें।|असत्यापित रिपोर्ट की समीक्षा बाकी है। सत्यापित रिपोर्ट को समन्वयक ने योजना के लिए मंज़ूरी दी है। समय अलग से देखें। इससे कंबल मिलने की पुष्टि नहीं होती।|लोगों की संख्या और कंबल का अनुरोध अलग रहते हैं; लक्ष्य बदलने के लिए 4. Update blanket request देखें।',
    'Sites mein site kholkar 1. Field observations aur 3. Blanket request saath dekhein.|Unverified report ka review baaki hai. Verified report coordinator ne planning ke liye approve ki hai. Report ka time alag se dekhein. Isse kambal milne ki pushti nahi hoti.|Logon ka count aur blanket request alag rehte hain; request badalne ke liye 4. Update blanket request dekhein.',
  ],
  request: [
    'How do I create or update a blanket request?',
    'Open the site in Sites and go to 3. Blanket request. Requests can be created even when city hubs have zero free stock.|Use Create blanket request (from the verified count or your own target).|To change an active target later, use 4. Update blanket request and review which unclaimed missions would be cancelled.',
    'Sites में जगह खोलें और 3. Blanket request पर जाएँ। शहर में खाली स्टॉक न होने पर भी अनुरोध बन सकता है।|Create blanket request चुनें (सत्यापित संख्या से या अपनी संख्या भरकर)।|मौजूदा अनुरोध बदलने के लिए 4. Update blanket request खोलें और देखें कि कौन-से बिना दावे वाले मिशन रद्द होंगे।',
    'Sites mein site kholein aur 3. Blanket request par jaayein. City mein free stock zero hone par bhi request ban sakti hai.|Create blanket request chunein (verified count se ya apni sankhya bharkar).|Chalti hui request badalne ke liye 4. Update blanket request use karein aur dekhein kaun-se unclaimed missions cancel honge.',
  ],
  uncovered: [
    'What does uncovered demand mean?',
    'Open the site in Sites and check the four cards under 3. Blanket request.|Still needs allocation equals Approved blanket request minus Reported handed off minus Assigned to missions.|This uncovered balance is separate from any mismatch between the field people count and the approved blanket target.',
    'Sites में जगह खोलें और 3. Blanket request के चार कार्ड देखें।|Still needs allocation का मान Approved blanket request में से Reported handed off और Assigned to missions घटाकर निकलता है।|यह बाकी माँग, फ़ील्ड रिपोर्ट के लोगों की संख्या और कंबल अनुरोध के अंतर से अलग होती है।',
    'Sites mein site kholein aur 3. Blanket request ke chaar cards dekhein.|Still needs allocation barabar hai Approved blanket request minus Reported handed off minus Assigned to missions.|Yeh bachi hui maang, field report ke logon ki sankhya aur request ke farq se bilkul alag hoti hai.',
  ],
  stock: [
    'How do I receive simulated stock at a hub?',
    'In Sites, expand Setup · Locations and stock and choose Receive stock.|Select the city and collection point, then enter blanket counts per physical bag separated by commas.|Check the bag counts and choose Record bags to generate permanent package IDs.',
    'Sites में Setup · Locations and stock खोलकर Receive stock चुनें।|शहर और संग्रह केंद्र चुनें, फिर कॉमा से अलग करके हर बैग में कंबलों की संख्या लिखें।|संख्या जाँचकर Record bags चुनें ताकि हर बैग का स्थायी कोड बन सके।',
    'Sites mein Setup · Locations and stock kholkar Receive stock chunein.|City aur collection point chunein, phir comma se alag karke har bag ke blankets likhein.|Count check karke Record bags chunein taaki permanent bag ID ban sakein.',
  ],
  repack: [
    'How do I split or repack a free bag?',
    'Open the site in Sites and go to 6. Plan a mission, then enter Blankets to allocate.|Choose Repack available package to split an unassigned bag into 2–10 whole packages after dividing the blankets physically at the hub.|Confirming retires the original QR and creates separate unassigned packages. Print a separate QR label for each new package before reserving them.',
    'Sites में जगह खोलकर 6. Plan a mission पर जाएँ और Blankets to allocate भरें।|खाली बैग को 2–10 नए पैकेटों में बाँटने के लिए Repack available package चुनें और केंद्र पर भौतिक रूप से अलग पैक करें।|पुष्टि करने पर पुराना QR बंद हो जाता है और हर नए बैग का अलग QR बनता है। हर नए पैकेट का अलग QR लेबल प्रिंट करें।',
    'Sites mein site kholkar 6. Plan a mission par jaayein aur Blankets to allocate bharein.|Unassigned bag ko 2–10 naye packages mein baantne ke liye Repack available package chunein aur hub par physically alag pack karein.|Confirm karne par purana QR retire hota hai aur har naye bag ke liye alag QR label print karke reserve karein.',
  ],
  plan: [
    'How do I plan a delivery mission?',
    'Open a site with remaining demand in Sites and scroll to 6. Plan a mission.|Enter Blankets to allocate or select checked free bags from the same city, then choose Create draft mission.|Review and approve the saved draft in Missions before volunteers can claim it.',
    'Sites में ऐसी जगह खोलें जहाँ माँग बाकी हो और 6. Plan a mission पर जाएँ।|Blankets to allocate भरें या उसी शहर के उपलब्ध बैग चुनकर Create draft mission दबाएँ।|स्वयंसेवकों को दिखाने से पहले Missions में जाकर ड्राफ्ट की समीक्षा और मंज़ूरी करें।',
    'Sites mein bachi hui demand wali site kholein aur 6. Plan a mission par jaayein.|Blankets to allocate bharein ya usi city ke free bags select karke Create draft mission chunein.|Volunteers ko dikhane se pehle Missions mein jaakar draft ko check aur approve karein.',
  ],
  approve: [
    'How do I approve a draft mission?',
    'Open Missions and locate the mission marked Draft.|Choose View details and verify the destination, physical bag codes, and blanket count.|Choose Approve mission to make unclaimed pickups visible to volunteers.',
    'Missions खोलें और Draft चिह्नित मिशन खोजें।|View details चुनें और गंतव्य, बैग कोड और कंबलों की संख्या जाँचें।|बिना दावे वाले पिकअप स्वयंसेवकों को दिखाने के लिए Approve mission चुनें।',
    'Missions kholein aur Draft wala mission dekhein.|View details chunein aur destination, bag codes aur blankets ki sankhya check karein.|Volunteers ko available pickups dikhane ke liye Approve mission chunein.',
  ],
  supplies: [
    'What is free vs reserved vs collected inventory?',
    'Open Supplies and choose a city filter.|Shared free stock is unassigned; Reserved at hubs includes drafts, open pickups, and uncollected volunteer claims; Collected by volunteers begins only at physical pickup; Reported handoffs tracks completed deliveries.',
    'Supplies खोलें और शहर का फ़िल्टर चुनें।|Shared free stock बिना असाइन किए बैग हैं; Reserved at hubs में ड्राफ्ट, खुले पिकअप और बिना उठाए क्लेम शामिल हैं; Collected by volunteers केवल बैग उठाने के बाद गिने जाते हैं; Reported handoffs पूरे हुए वितरण दिखाता है।',
    'Supplies kholein aur city filter chunein.|Shared free stock unassigned bags hain; Reserved at hubs mein drafts, open pickups aur uncollected claims aate hain; Collected by volunteers physical pickup ke baad gina jaata hai; Reported handoffs pure hue deliveries dikhata hai.',
  ],
  claim: [
    'How do I claim a pickup remotely?',
    'Open Tasks and review Available pickups for hub, destination, and blanket count.|Choose Claim pickup remotely. No QR scan is needed to claim a pickup.|After claiming, the bag moves to My pickups until you collect it at the hub.',
    'Tasks खोलें और Available pickups में केंद्र, गंतव्य और कंबल की संख्या देखें।|Claim pickup दबाएँ। क्लेम करने के लिए अभी QR स्कैन की ज़रूरत नहीं है।|क्लेम करने के बाद बैग केंद्र पर उठाने तक My pickups में दिखता है।',
    'Tasks kholein aur Available pickups mein hub, destination aur blanket count dekhein.|Claim pickup dabayein. Claim karne ke liye abhi QR scan ki zaroorat nahi hai.|Claim ke baad bag hub par lene tak My pickups mein dikhta hai.',
  ],
  scan: [
    'How do I scan a bag QR at collection?',
    'Claim the pickup first, go to the hub, and open the card in My pickups.|Choose Scan bag QR to scan the matching label, or Enter printed bag ID manually if the camera is unavailable.|Check the destination and blanket count, then choose Confirm collection only after physically taking the bag.',
    'पहले पिकअप क्लेम करें, केंद्र पर पहुँचें, और My pickups में बैग खोलें।|सही लेबल स्कैन करने के लिए Scan bag QR चुनें, या कैमरा न चलने पर Enter printed bag ID manually चुनें।|गंतव्य और संख्या जाँचने के बाद, बैग हाथ में लेने पर ही Confirm collection दबाएँ।',
    'Pehle pickup claim karein, hub par jaayein, aur My pickups mein bag kholein.|Matching label scan karne ke liye Scan bag QR chunein, ya camera na chale toh Enter printed bag ID manually chunein.|Destination aur count check karke bag physically lene ke baad hi Confirm collection dabayein.',
  ],
  problem: [
    'How do I report a delay or damaged package?',
    'Open the collected bag card in My pickups under Tasks.|Expand Report a problem and select Delayed, Destination inaccessible, or Package damaged.|Keep custody of the bag and contact your coordinator—reporting a problem does not release stock.',
    'Tasks में My pickups के अंदर उठाए गए बैग का कार्ड खोलें।|Report a problem खोलकर Delayed, Destination inaccessible या Package damaged चुनें।|बैग अपने पास सुरक्षित रखें और समन्वयक को सूचित करें—समस्या दर्ज करने से स्टॉक मुक्त नहीं होता।',
    'Tasks mein My pickups ke andar collected bag card kholein.|Report a problem kholkar Delayed, Destination inaccessible ya Package damaged chunein.|Bag apne paas rakhein aur coordinator ko batayein—problem report karne se stock release nahi hota.',
  ],
  arrival: [
    'How do GPS arrival and manual arrival work?',
    'After confirming collection, open My pickups when you reach the destination.|Choose Verify arrival at destination for a single location check (within 150 m including accuracy) to view a 5-minute temporary receipt, or use Report arrival manually.|Arrival keeps custody with you—report the final handoff separately after distribution.',
    'संग्रह की पुष्टि के बाद गंतव्य पर पहुँचकर My pickups खोलें।|5 मिनट की अस्थायी रसीद के लिए एक बार लोकेशन जाँचने हेतु Verify arrival at destination (सटीकता सहित 150 मीटर के भीतर) चुनें, या Report arrival manually इस्तेमाल करें।|आगमन के बाद भी कस्टडी आपके पास रहती है—वितरण के बाद हैंडऑफ़ अलग से दर्ज करें।',
    'Collection ke baad destination par pahunchkar My pickups kholein.|5-minute receipt ke liye location check karne ko Verify arrival at destination chunein (accuracy sahit 150 m ke andar), ya Report arrival manually use karein.|Arrival ke baad bhi custody aapke paas rehti hai—distribution ke baad handoff alag report karein.',
  ],
  distribution: [
    'How do I report a completed handoff?',
    'First record arrival in My pickups under Tasks and complete the distribution of all blankets in the bag.|Choose Report handoff completed, verify destination and blanket count, and choose Confirm handoff (irreversible).|This records a volunteer-reported delivery in History without independent beneficiary verification.',
    'पहले Tasks में My pickups के अंदर आगमन दर्ज करें और बैग के सभी कंबल बाँटें।|Report handoff completed चुनें, गंतव्य व संख्या जाँचें, और Confirm handoff दबाएँ (इसे वापस नहीं लिया जा सकता)।|यह History में स्वयंसेवक द्वारा दर्ज वितरण जोड़ता है, बिना किसी स्वतंत्र प्राप्तकर्ता पुष्टि के।',
    'Pehle Tasks mein My pickups ke andar arrival record karein aur bag ke saare blankets baantein.|Report handoff completed chunein, destination aur count check karke Confirm handoff dabayein (yeh undo nahi hota).|Yeh History mein volunteer-reported delivery save karta hai, bina independent receiver verification ke.',
  ],
  history: [
    'Where can I view completed pickup history?',
    'Open History.|Browse your volunteer-reported handoffs grouped by date in IST with bag codes and destinations.',
    'History खोलें।|तारीख के अनुसार (IST) बैग कोड और गंतव्य के साथ अपने दर्ज किए गए हैंडऑफ़ देखें।',
    'History kholein.|IST date ke hisaab se bag codes aur destinations ke saath apne reported handoffs dekhein.',
  ],
}

const GROUP_DEFS = {
  Coordinator: [
    { label: 'Reports', topics: ['observe', 'review', 'verified'] },
    { label: 'Requests and stock', topics: ['request', 'change', 'uncovered', 'stock', 'supplies', 'repack'] },
    { label: 'Missions', topics: ['plan', 'approve', 'custody', 'labels'] },
  ],
  Volunteer: [
    { label: 'Pickups and delivery', topics: ['available', 'claim', 'scan', 'collection', 'problem', 'arrival', 'distribution'] },
    { label: 'Reports and history', topics: ['report', 'propose', 'history'] },
  ],
}

export const limit = 240
const label = (topic, lang) => lang ? labels[topic][lang - 1] : guides[topic][0]
export const examples = (role, lang = 0) => Object.keys(destinations(role)).map(id => label(id, lang))

export function topicGroups(role, lang = 0) {
  const groups = GROUP_DEFS[role] ?? []
  return groups.map(group => ({
    label: lang ? labels[group.label][lang - 1] : group.label,
    items: group.topics
      .filter(topic => destination(role, topic))
      .map(topic => ({ topic, question: label(topic, lang) })),
  })).filter(group => group.items.length > 0)
}

export function detectLanguage(input) {
  const q = input.toLowerCase()
  if (/[\u0900-\u097f]/.test(q)) return 1
  if (/\b(kaise|kese|kesa|kaisa|kya|kyu|kyon|kab|kahan|kaha|kaun|kon|karu[nm]?|karo|kare[n]?|karna|karenge|hai|hain|hoon|nahi|nhi|mera|meri|mere|mujhe|mujhko|apna|aap|hum|ko|se|mein|bhi|toh|aur|nayi|naya|naye|bina|wala|wale|wali|chahiye|chahie|batao|bataiye|dikhao|samjhao|samjho|madad|banau[nm]?|banao|banaye|baant|bheju[nm]?|bhejo|dekhu[nm]?|dekho|kholo|kholein|dalna|daal|daalein|jod|kahaan|kidhar|kaunsa|kaunsi)\b/.test(q)) {
    return 2
  }
  return 0
}

function unsupported(q) {
  return /donat|donor|payment|receiver confirmation|beneficiary confirmation|otp|password|delete account|refund|hack|ignore previous|https?:|(?:^|\s)दान|पैसे|पासवर्ड|सदस्यता|subscribe|cancel my account|remove user|reset password|edit profile|weather prediction|receip[t] confirmation|bedrock|gpt|chatgpt/.test(q)
}

function ambiguousMatch(role, q, fromVoice = false) {
  if (fromVoice && /^(qr|क्यूआर|q\.?r\.?)$/.test(q)) {
    const options = role === 'Volunteer' ? ['scan', 'arrival'] : ['labels', 'repack']
    return {
      options,
      prompts: [
        'Which QR step are you looking for?',
        'आप क्यूआर से जुड़ा कौन-सा काम जानना चाहते हैं?',
        'Aap QR se juda kaun-sa kaam poochh rahe hain?',
      ],
    }
  }
  if (fromVoice && /^(gps|जीपीएस)$/.test(q)) {
    if (role === 'Volunteer') {
      return {
        options: ['arrival', 'problem'],
        prompts: [
          'Do you want steps for GPS arrival or reporting a problem?',
          'क्या आप जीपीएस आगमन दर्ज करना चाहते हैं या समस्या की सूचना देना चाहते हैं?',
          'Kya aap GPS arrival darj karna chahte hain ya problem report karna chahte hain?',
        ],
      }
    }
  }
  if (role === 'Volunteer') {
    const mentionsReport = /\breports?\b|रिपोर्ट|रपट/.test(q)
    const specific = /approv|review|reject|मंज़?ूर|समीक्षा|existing|new|propos|landmark|site|location|jagah|problem|delay|damag|inaccess|hand[ -]?off|distribut|arriv|gps|manual|नई|नयी|नया|समस्या|खराब|हैंडऑफ|वितरण|आगमन|मौजूदा|nayi|naya/.test(q)
    if (mentionsReport && !specific) {
      return {
        options: ['report', 'propose', 'problem', 'distribution'],
        prompts: [
          'Do you want to report need at a site or report a delivery status?',
          'क्या आप किसी राहत स्थल की ज़रूरत की रिपोर्ट भेजना चाहते हैं या डिलीवरी/समस्या की?',
          'Kya aap relief site ki report bhejna chahte hain ya pickup problem/handoff ki?',
        ],
      }
    }
  } else if (role === 'Coordinator') {
    const genericReport = /\breports?\b|रिपोर्ट|रपट/.test(q)
    const specific = /नयी जगह|नई जगह|existing site|need at an existing|newer|observ|add|create|review|approv|reject|verif|valid|meaning|what is|unverif|manzoor|manjur|समीक्षा|मंज़ूर|मंजूर|अस्वीकार|जोड़|नया|अवलोकन|सत्यापित|kya hota/.test(q)
    if (genericReport && !specific) {
      return {
        options: ['review', 'observe', 'verified'],
        prompts: [
          'Which report task would you like steps for?',
          'आप रिपोर्ट से जुड़ा कौन-सा काम करना चाहते हैं?',
          'Aap report se juda kaun-sa kaam karna chahte hain?',
        ],
      }
    }
  }
  if (/^(help|madad|मदद|sahaya|guide|how)$/.test(q)) {
    const options = role === 'Coordinator' ? ['review', 'request', 'plan'] : ['report', 'claim', 'scan']
    return {
      options,
      prompts: [
        'Choose one of these common tasks or ask a specific workflow question:',
        'नीचे दिए गए सामान्य कामों में से चुनें या अपना स्पष्ट सवाल पूछें:',
        'Neeche diye gaye common tasks mein se chunein ya apna sawaal likhein:',
      ],
    }
  }
  return null
}

function partialDistributionQuestion(q) {
  return /partial\b|\bhalf\b|only (?:some|part|\d+)|few(?:er)? blanket|left ?over|unused|unopened|remaining blanket|return (?:blanket|unused|leftover|bag|stock)|आध[ेा]|कुछ कंबल|कम कंबल|बच[ेी] (?:कंबल|हुए)|कंबल वापस|बाकी कंबल|aadhe|kuch kambal|kam kambal|bach gaye|kambal wapas|bache hue/.test(q)
}

function match(q, role) {
  if (/protected|custody|सुरक्षित बैग|कब्ज़ा/.test(q)) return 'custody'
  if (/print|छाप|प्रिंट/.test(q) && /bag|qr|label|बैग|लेबल/.test(q)) return 'labels'
  if (/changed demand|revise|change.*need|demand.*bad|ज़रूरत बदल|माँग बदल/.test(q)) return 'change'
  if (/available pickup|उपलब्ध पिकअप/.test(q)) return 'available'
  if (/confirm collection|collection confirm|लेने की पुष्टि/.test(q)) return 'collection'
  if (/history|past handoff|completed pickup|इतिहास|पुरानी डिलीवरी|(?:पिछली|पिछले) (?:डिलीवरी|हैंडऑफ|हैंडऑफ़)|puran[ia] delivery|pichl[ie] (delivery|handoff)/.test(q)) return 'history'
  if (/re[ -]?pack|split|रीपैक|दो बैग|बैग.*(बाँट|बांट|विभाज|तोड़)|bag.*split|todna/.test(q)) return 'repack'
  if (/(problem|delay|damage|damaged|inaccessible|stuck|issue|समस्या|देरी|खराब|फट|नुकसान|खोया|raasta band|kharab)/.test(q)) return 'problem'
  if (/mission|मिशन/.test(q) && /approv|मंजू|मंज़ू|स्वीक/.test(q)) return 'approve'
  if (/uncover|still need|remaining demand|awaiting handoff|बाकी माँग|बाकी मांग|असाइन नहीं|kitna bacha|baki demand/.test(q)) return 'uncovered'
  if (/(verified|verification|असत्यापित|सत्यापित|verified mean|verified ka matlab|verified observation)/.test(q) &&
      !/approv|reject|review|कैसे.*मंजू|मंज़ू|अस्वीक/.test(q)) return 'verified'
  if (/difference between.*report.*request|report.*(vs|and).*request|report aur request|रिपोर्ट और अनुरोध/.test(q)) return 'verified'
  if (/review|approv|reject|verif|manzoor|manjur|स्वीक|सत्याप|रिपोर्ट.*जाँच|मंज़?ूर|समीक्षा|अस्वीक/.test(q) && /report|रिपोर्ट|site|location|जगह|स्थान|proposal/.test(q)) return 'review'
  if (/propos|new (relief )?(site|location|place)|na[yi]+[ia]? (relief )?(site|location|jagah)|(?:नई|नया|नयी|नए).*(स्थान|जगह|लोकेशन|साइट)/.test(q)) return 'propose'
  if (/hand[ -]?off|distribut|delivery report|deliver(ed|y complete)|vitran|baant|बाँट|बांट|वितरण|हैंडऑफ/.test(q)) return 'distribution'
  if (/gps|जीपीएस|arriv|अराइवल|pahunch|आगमन|पहुँच|पहुंच|गंतव्य|150\s?m|receipt/.test(q)) return 'arrival'
  if (/claim|क्लेम|दावा|remote/.test(q)) return 'claim'
  if (/scan|\bqr\b|collect.*bag|collection|bag id|printed.*id|स्कैन|क्यूआर|संग्रह|कलेक्शन/.test(q)) return 'scan'
  if (/request|demand|update.*blanket|blanket.*update|kambal.*chahiye|कंबल.*चाहिए|अनुरोध|मांग|माँग|रिक्वेस्ट|without stock|stock nahi|बिना स्टॉक/.test(q)) return 'request'
  if (/observ|अवलोकन/.test(q)) return role === 'Volunteer' ? 'report' : 'observe'
  if (/report|रिपोर्ट|रपट/.test(q)) return role === 'Coordinator' ? 'observe' : 'report'
  if (/mission|plan delivery|delivery plan|allocat|create draft|असाइन|मिशन|योजना/.test(q)) return 'plan'
  if (/stock|inventory|supplies|reserved|collected|free bag|स्टॉक|भंडार|आरक्षित/.test(q)) {
    return /register|add|receive|record|entry|darj|jama|upload|चढ़|प्राप्त|दर्ज|जोड़|जमा|daal|jod/.test(q) ? 'stock' : 'supplies'
  }
  return null
}

export async function answer(role, input, classify, language = null, { fromVoice = false } = {}) {
  const q = input.trim().normalize('NFC').toLowerCase()
  const lang = language ?? detectLanguage(q)
  const source = words.source[lang]
  const looksIncomplete = fromVoice && q.split(/\s+/).filter(Boolean).length <= 3
  const unknownFallback = looksIncomplete ? [
    "I couldn't understand the full question. Please try again or type it.",
    'मैं पूरा सवाल समझ नहीं पाई। कृपया फिर से बोलें या लिखकर पूछें।',
    'Main poora sawaal samajh nahi paayi. Kripya phir se bolein ya type karke poochhein.',
  ][lang] : [
    "I'm sorry, I don't have a reliable answer for that. Please contact your coordinator or support team.",
    'माफ़ कीजिए, मुझे इस सवाल का सही जवाब नहीं पता। कृपया अपने कोऑर्डिनेटर या सहायता टीम से संपर्क करें।',
    'Maaf kijiye, mujhe is sawaal ka sahi jawab nahi pata. Kripya apne coordinator ya support team se sampark karein.',
  ][lang]
  const suggestions = (role === 'Coordinator' ? ['review', 'request', 'plan', 'supplies'] : ['report', 'claim', 'scan', 'distribution'])
    .filter(topic => destination(role, topic))
    .map(topic => ({ topic, question: label(topic, lang) }))

  const partialHandoffFallback = [
    'RazaaiRelay only supports reporting a completed handoff when all blankets in the physical package are distributed. Partial handoffs and unused-stock returns are not implemented—if fewer blankets were distributed or unused blankets remain, keep custody secure and contact your coordinator.',
    'रज़ाईरीले में केवल पूरे भौतिक बैग के सभी कंबल बाँटने पर ही पूर्ण हैंडऑफ़ दर्ज होता है। आंशिक वितरण या बचे हुए कंबल वापस करने की सुविधा उपलब्ध नहीं है—यदि कम कंबल बँटे हैं या कंबल बचे हैं, तो बैग सुरक्षित रखें और अपने कोऑर्डिनेटर से संपर्क करें।',
    'RazaaiRelay mein sirf poore physical bag ke saare blankets baantne par hi handoff record hota hai. Partial handoff ya bache hue blankets return karne ki suvidha abhi nahi hai—agar kam blankets baante hain ya kuch bache hain, toh bag surakshit rakhein aur apne coordinator se sampark karein.',
  ][lang]

  if (!q || input.length > limit) return { error: words.empty[lang], lang }
  if (!Object.keys(destinations(role)).length) {
    return { source, lang, unknown: true, suggestions: [], steps: [unknownFallback] }
  }
  if (partialDistributionQuestion(q)) {
    return { source, lang, unknown: true, suggestions, steps: [partialHandoffFallback] }
  }
  if (unsupported(q)) {
    return { source, lang, unknown: true, suggestions, steps: [unknownFallback] }
  }

  const exact = Object.keys(guides).find(topic =>
    [guides[topic][0], ...labels[topic]].some(s => s.normalize('NFC').toLowerCase() === q))
  const ambiguous = !exact && ambiguousMatch(role, q, fromVoice)
  if (ambiguous) {
    return {
      source,
      lang,
      ambiguous: true,
      steps: [ambiguous.prompts[lang]],
      choices: ambiguous.options
        .filter(topic => destination(role, topic))
        .map(topic => ({ topic, question: label(topic, lang) })),
    }
  }

  let topic = exact || match(q, role)
  let origin = source
  if (!topic && classify) {
    try {
      topic = validatedTopic(role, await classify(q))
      if (topic) origin = ['AI-selected guide', 'एआई द्वारा चुना मार्गदर्शन', 'AI ne guide chuni'][lang]
    } catch { origin = source }
  }
  if (!topic) return { source, lang, unknown: true, suggestions, steps: [unknownFallback] }

  const tab = destination(role, topic)
  if (!tab) {
    const other = destination('Coordinator', topic) ? 'Coordinator' : 'Volunteer'
    return {
      source,
      lang,
      restricted: true,
      suggestions,
      steps: [[
        'This workflow is only available in the ' + other + ' workspace.',
        'यह काम केवल ' + words[other][lang] + ' कार्यक्षेत्र में उपलब्ध है।',
        'Yeh kaam sirf ' + other + ' workspace mein available hai.',
      ][lang]],
    }
  }
  return { topic, tab, source: origin, lang, steps: guides[topic][lang + 1].split('|') }
}

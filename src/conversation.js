import { answer, detectLanguage, topicGroups } from './guide.js'

export const controls = {
  next: ['Next step','अगला कदम','Agla kadam'],
  previous: ['Previous step','पिछला कदम','Pichhla kadam'],
  explain: ['Explain this step','यह कदम समझाएँ','Yeh kadam samjhaayein'],
  restart: ['Start over','फिर से शुरू करें','Phir se shuru karein'],
  step: ['Step','कदम','Kadam'],
  resume: ['Resume guide','वहीं से जारी रखें','Wahin se jaari rakhein'],
  done: ['Last step. Check the result in the workspace.','अंतिम कदम। कार्यक्षेत्र में परिणाम जाँचें।','Aakhri kadam. Workspace mein result dekhein.'],
  first: ['Already at the first step.','यह पहला कदम है।','Yeh pehla kadam hai.'],
}
const hints = [
  ['review',
    ['A proposed location needs a site decision before its report can be reviewed.','नई जगह की रिपोर्ट की जाँच से पहले उस जगह पर निर्णय लें।','Nayi jagah ki report dekhne se pehle site ka faisla karein.'],
    ['Check for duplicate sites and private addresses before accepting the pin.','पिन स्वीकार करने से पहले जाँचें कि जगह पहले से दर्ज या निजी पता तो नहीं है।','Pin approve karne se pehle duplicate site aur private address check karein.'],
    ['The decision applies to evidence. Set the blanket target separately in Sites.','निर्णय रिपोर्ट पर है। कंबलों का लक्ष्य अलग से Sites में तय करें।','Faisla report ka hai. Kambal ka target Sites mein alag se rakhein.']],
  ['request',
    ['Recording demand first lets the team see a shortage even with empty hubs.','स्टॉक खाली हो तो भी अनुरोध से टीम को कमी दिखती है।','Stock khaali ho tab bhi request se team ko kami dikhti hai.'],
    ['Use the total number of blankets you approve. People reported are a separate measure.','मंज़ूर कंबलों का कुल अंक भरें। रिपोर्ट में लोगों की गिनती अलग है।','Approved kambal ka total bharein. Report mein logon ka count alag hai.'],
    ['Include prior handoffs in the new total. Only whole unclaimed missions can be cancelled.','नए कुल में पहले बाँटे कंबल शामिल करें। केवल पूरे बिना दावे वाले मिशन रद्द हो सकते हैं।','Naye total mein pehle baante kambal shaamil karein. Sirf poore unclaimed mission cancel ho sakte hain.']],
  ['propose',
    ['Search the existing list first to avoid duplicates.','दोहरी प्रविष्टि से बचने के लिए पहले सूची जाँचें।','Duplicate se bachne ke liye pehle list dekhein.'],
    ['Use a public meeting point, never a private home address.','सार्वजनिक मिलन बिंदु चुनें। घर का पता न दें।','Public meeting point chunein. Ghar ka pata na dein.'],
    ['A pending proposal is hidden from mission planning until approved.','लंबित प्रस्ताव को मंज़ूरी मिलने से पहले वहाँ मिशन नहीं बनता।','Approval se pehle pending jagah ke liye mission nahi banta.']],
  ['observe report verified',
    ['Check the pin or site name to avoid mixing two counts.','गिनती सही जगह से जोड़ने के लिए पिन या नाम जाँचें।','Sahi jagah ke liye pin ya naam check karein.'],
    ['Count each person once. Age groups are part of the total.','हर व्यक्ति को एक बार गिनें। आयु समूह कुल संख्या में शामिल हैं।','Har vyakti ko ek baar ginein. Age groups total mein shaamil hain.'],
    ['Review and approval of evidence alone do not reserve bags.','सिर्फ़ रिपोर्ट की मंज़ूरी से बैग आरक्षित नहीं होते।','Sirf report approve karne se bag reserve nahi hote.']],
  ['change uncovered plan approve custody',
    ['Compare the approved blanket total with the latest report of people.','मंज़ूर कंबलों की तुलना ताज़ा रिपोर्ट में लोगों की संख्या से करें।','Approved kambal aur latest report ke logon ka count alag dekhein.'],
    ['Subtract assigned blankets and reported handoffs once each to find the gap.','बाकी ज़रूरत के लिए आवंटित और बाँटे गए कंबल एक बार घटाएँ।','Baaki zaroorat ke liye assigned aur baante hue kambal ek baar ghataayein.'],
    ['A draft reserves whole bags. Approval opens pickup. Claimed or collected bags stay protected.','मसौदे में पूरे बैग आरक्षित होते हैं। मंज़ूरी पर पिकअप खुलता है। दावे वाले और लिए गए बैग सुरक्षित रहते हैं।','Draft poore bag reserve karta hai. Approval par pickup khulta hai. Claimed aur collected bag surakshit hain.']],
  ['stock supplies repack labels',
    ['Free stock is shared across the city.','खाली स्टॉक पूरे शहर के लिए साझा है।','Free stock poore shehar ke liye hai.'],
    ['Match each physical bag to its printed ID and blanket count.','हर बैग का छपा कोड और कंबलों की संख्या मिलाएँ।','Har bag ka printed code aur kambal ginein.'],
    ['Check the total before saving to avoid counting a bag twice.','दोहरी गिनती रोकने के लिए सहेजने से पहले कुल जाँचें।','Save karne se pehle total dekhein, ek bag do baar na ginein.']],
  ['available claim scan collection',
    ['A remote claim reserves a bag without confirming collection.','दूर से दावा करने पर बैग आरक्षित होता है। संग्रह अलग से दर्ज होता है।','Door se claim par bag reserve hota hai. Collection alag hai.'],
    ['A label identifies the bag. Only the signed-in owner can collect it.','लेबल बैग पहचानता है। केवल दावा करने वाला स्वयंसेवक ही उसे ले सकता है।','Label bag pehchanta hai. Sirf claim karne wala hi bag le sakta hai.'],
    ['Confirm only when you have the bag in hand.','बैग हाथ में आने पर ही पुष्टि करें।','Bag haath mein aane par hi confirm karein.']],
  ['problem arrival distribution history',
    ['Check the bag and destination before recording progress.','प्रगति दर्ज करने से पहले बैग और गंतव्य जाँचें।','Progress darj karne se pehle bag aur jagah dekhein.'],
    ['An arrival record or issue leaves the bag in your custody.','आगमन या समस्या दर्ज करने पर बैग आपके पास रहता है।','Arrival ya problem darj karne ke baad bag aapke paas rehta hai.'],
    ['A reported handoff is final and does not independently verify receipt.','वितरण दर्ज करना अंतिम है। यह स्वतंत्र प्राप्ति प्रमाण नहीं है।','Handoff final hai. Yeh alag se receipt ka saboot nahi hai.']],
]

export function explanation(topic, index, lang) {
  return hints.find(([topics]) => topics.split(' ').includes(topic))?.[index+1]?.[lang]
}

export function command(value) {
  const q = value.trim().toLowerCase().replace(/[?।!]+$/, '')
  if (/^(next( step)?|what next|what's next|आगे( क्या)?|अगला( कदम)?|ab kya|aage|agla( kadam)?)$/.test(q)) return 'next'
  if (/^(previous( step)?|back|पीछे|पिछला( कदम)?|peeche|pichhla)$/.test(q)) return 'previous'
  if (/^(explain( this( step)?)?|why|क्यों|समझाओ|समझाएँ|kyu|kyun|samjhao)$/.test(q)) return 'explain'
}

export function move(turn, action) {
  const last = turn.results[0].steps.length - 1
  const index = turn.index + (action === 'previous' ? -1 : action === 'next' ? 1 : 0)
  return {...turn, action, index:Math.max(0,Math.min(last,index)),
    note:index < 0 ? 'first' : index > last ? 'done' : null}
}

export async function turnFor(role, value, selectedTopic, options) {
  const lang = detectLanguage(value)
  const results = await Promise.all([0,1,2].map(l => answer(role,value,undefined,l,options)))
  const titles = results.map((result,l) => topicGroups(role,l).flatMap(g=>g.items)
    .find(item=>item.topic===result.topic)?.question)
  const prompts = titles.map(title => selectedTopic && title ? title : value)
  return {results, prompts, titles, lang, index:0}
}

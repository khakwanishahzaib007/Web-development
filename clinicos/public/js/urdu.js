/**
 * Urdu for the part of a prescription the patient reads.
 *
 * Only whole, known phrases are translated. Anything else comes back as null so
 * the page can show the doctor's own words and say so: a dosage must never be
 * guessed. Have an Urdu-reading doctor check every phrase added here.
 */
const FREQUENCY = {
  'once daily': 'دن میں ایک بار',
  'twice daily': 'دن میں دو بار',
  'three times daily': 'دن میں تین بار',
  'four times daily': 'دن میں چار بار',
  'once a week': 'ہفتے میں ایک بار',
  'at bedtime': 'رات کو سوتے وقت',
  'if needed': 'صرف ضرورت پڑنے پر',
};
const INSTRUCTION = {
  'take with food': 'کھانے کے ساتھ لیں',
  'take after food': 'کھانے کے بعد لیں',
  'take before food': 'کھانے سے پہلے لیں',
  'take on an empty stomach': 'خالی پیٹ لیں',
  'take with plenty of water': 'زیادہ پانی کے ساتھ لیں',
  'take at the same time each morning': 'روزانہ صبح ایک ہی وقت پر لیں',
  'finish the full course': 'دوا کا پورا کورس مکمل کریں',
  'shake well before use': 'استعمال سے پہلے اچھی طرح ہلائیں',
  'rinse your mouth, do not swallow': 'اس سے کلی کریں، نگلیں نہیں',
  'may cause drowsiness, do not drive': 'اس سے نیند آ سکتی ہے، گاڑی نہ چلائیں',
  'for external use only': 'صرف بیرونی استعمال کے لیے',
  'two sprays in each nostril': 'ہر نتھنے میں دو اسپرے کریں',
  'two puffs, 15 minutes before exercise': 'ورزش سے 15 منٹ پہلے دو پف لیں',
};
const UNIT = { day: ['دن', 'دن'], week: ['ہفتہ', 'ہفتے'], month: ['مہینہ', 'مہینے'] };
export const INSTRUCTIONS = ['Take with food', 'Take after food', 'Take before food', 'Take on an empty stomach', 'Take with plenty of water', 'Take at the same time each morning', 'Finish the full course', 'Shake well before use', 'Rinse your mouth, do not swallow', 'May cause drowsiness, do not drive', 'For external use only'];

const plain = (text) => text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');
export const isUrdu = (text) => /[؀-ۿ]/.test(text ?? '');

function frequency(text) {
  const known = lookup(FREQUENCY, text);
  if (known) return known;
  const every = /^every (\d{1,2}) hours( if needed)?$/.exec(text);
  if (every) return `ہر ${every[1]} گھنٹے بعد${every[2] ? `، ${FREQUENCY['if needed']}` : ''}`;
  const base = / if needed$/.test(text) && lookup(FREQUENCY, text.replace(/ if needed$/, ''));
  return base ? `${base}، ${FREQUENCY['if needed']}` : null;
}
function duration(text) {
  const [, n, unit] = /^(\d{1,3}) (day|week|month)s?$/.exec(text) ?? [];
  return n ? `${n} ${UNIT[unit][n === '1' ? 0 : 1]}` : null;
}
function instructions(text) {
  const most = /^no more than (\d+(?:\.\d+)?) g in 24 hours$/.exec(text);
  return lookup(INSTRUCTION, text) ?? (most ? `24 گھنٹوں میں ${most[1]} گرام سے زیادہ نہ لیں` : null);
}
const KIND = { frequency, duration, instructions };

const lookup = (table, text) => (Object.hasOwn(table, text) ? table[text] : null);
/** The Urdu for one field, the text itself if it was typed in Urdu, or null when there is none. */
export const toUrdu = (kind, text) => (isUrdu(text) ? text : KIND[kind](plain(text)));

export const HEADINGS = { title: 'مریض کے لیے ہدایات', medicine: 'دوا', frequency: 'کب لیں', duration: 'مدت', instructions: 'ہدایات', next: 'اگلا معائنہ' };

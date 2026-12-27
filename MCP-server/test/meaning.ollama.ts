import { afterAll, beforeAll, expect, it } from 'vitest';
import { OllamaEmbedder } from '../src/library/embedder.ts';
import { startApp, type TestApp } from './helpers/app.ts';

const URL = 'http://127.0.0.1:11434';

const TEXTS: Record<string, string> = {
  vac: 'כל עובד זכאי ל-18 ימי חופשה בשנה. את הבקשה מגישים שבועיים מראש דרך המערכת.',
  park: 'Cars may be left in the basement garage. Guests need a permit from reception.',
  sec: 'Change your password every ninety days and never share it with a colleague.',
  food: 'ארוחת צהריים מוגשת בחדר האוכל בין שתים עשרה לשתיים. יש גם אפשרות צמחונית.',
  bud: 'The marketing budget for project ZX-7731 is 40,000 dollars. It was approved in March.',
  sick: 'עובד שחלה יודיע למנהל עד השעה תשע בבוקר ויביא אישור רפואי אם נעדר יותר מיומיים.',
  lap: 'New laptops are ordered by the IT team. Delivery takes about ten business days.',
  meet: 'ישיבת צוות מתקיימת בכל יום ראשון בעשר. מי שלא יכול להגיע יעדכן מראש את ראש הצוות.',
  exp: 'החזר הוצאות נסיעה ישולם עם המשכורת, אחרי שהעובד מצרף קבלות לטופס 114.',
  fire: 'If the fire alarm rings, leave by the stairs and gather in the parking lot across the street.',
  train: 'The company pays for one professional course per employee each year, up to 5,000 dollars.',
  wfh: 'והנוהל החדש מאפשר עבודה מהבית יומיים בשבוע, בתיאום עם המנהל הישיר.',
  vpn: 'To reach internal systems from outside the office, connect with the VPN client first.',
  gift: 'אין לקבל מתנות מספקים בשווי של יותר מ-200 שקלים ללא אישור של היועצת המשפטית.',
};

// Many tickets that differ only in small details, so exact numbers matter.
const PEOPLE = ['Dana', 'Yossi', 'Noa', 'Amir', 'Ruth'];
const TOPICS = ['login page', 'invoice export', 'תקלה במסך הבית', 'שיפור מהירות', 'mobile menu', 'דוח חודשי'];
for (let i = 0; i < 120; i++) {
  const half = i >> 1;
  TEXTS['t' + i] =
    i % 2 === 1
      ? `Ticket HR-${2000 + i} about the ${TOPICS[i % 6]} was handled by ${PEOPLE[i % 5]} and is now closed after review.`
      : `קריאה HR-${2000 + i} בנושא ${TOPICS[half % 6]} טופלה על ידי ${PEOPLE[half % 5]} ונסגרה לאחר בדיקה.`;
}

const QUESTIONS: [question: string, answer: string][] = [
  ['מתי אפשר לצאת לנופש ולנוח?', 'vac'],
  ['where do visitors put their vehicle?', 'park'],
  ['How much time off do employees get?', 'vac'],
  ['איפה אורחים משאירים את הרכב?', 'park'],
  ['כל כמה זמן צריך להחליף סיסמה?', 'sec'],
  ['ZX-7731', 'bud'],
  ['who approved project ZX-7731 and when was it?', 'bud'],
  ['מה עושים כשלא מרגישים טוב?', 'sick'],
  ['how long until I get a new computer?', 'lap'],
  ['כמה זמן לוקח לקבל מחשב נייד?', 'lap'],
  ['when is the weekly team meeting?', 'meet'],
  ['טופס 114', 'exp'],
  ['מה צריך לעשות עם טופס 114 אחרי הנסיעה?', 'exp'],
  ['how do I get my travel costs back?', 'exp'],
  ['מה עושים אם יש שריפה?', 'fire'],
  ['where do we go when the alarm rings?', 'fire'],
  ['האם החברה משלמת על לימודים?', 'train'],
  ['נוהל', 'wfh'],
  ['can I work from home?', 'wfh'],
  ['כמה ימים בשבוע אפשר לעבוד מהבית?', 'wfh'],
  ['איך מתחברים למערכות מחוץ למשרד?', 'vpn'],
  ['may I accept a present from a supplier?', 'gift'],
  ['מותר לקבל מתנה מספק?', 'gift'],
  ['is there vegetarian food for lunch?', 'food'],
  ['באיזו שעה אוכלים?', 'food'],
  ['what is the marketing budget?', 'bud'],
  ['HR-2041', 't41'],
  ['hr-2087', 't87'],
  ['what did they decide about ticket HR-2063 last week?', 't63'],
  ['מה הסטטוס של קריאה HR-2018?', 't18'],
  ['who handled HR-2099', 't99'],
  ['מי טיפל ב-HR-2054 ומתי זה נסגר', 't54'],
  ['can you summarize everything we know regarding HR-2007 for the manager', 't7'],
  ['2110', 't110'],
];

let app: TestApp;

beforeAll(async () => {
  const embedder = new OllamaEmbedder(URL, 'bge-m3');
  await embedder.embed(['load the model']); // the first call can be slow
  app = await startApp({}, embedder);
  const uploads = await Promise.all(
    Object.entries(TEXTS).map(([name, text]) => app.upload(`${name}.txt`, text)),
  );
  for (const { body } of uploads) expect((await app.waitFor(body.file.id)).error).toBeNull();
});
afterAll(() => app.close());

it.each(QUESTIONS)('"%s" finds %s in the first three results', async (query, name) => {
  const { data } = await app.tool('search_files', { query, limit: 3 });
  expect(data.results.map((hit: { file_name: string }) => hit.file_name)).toContain(`${name}.txt`);
});

it('says what to run when the model is missing or Ollama is off', async () => {
  await expect(new OllamaEmbedder(URL, 'no-such-model').embed(['x'])).rejects.toThrow(
    /ollama pull no-such-model/,
  );
  await expect(new OllamaEmbedder('http://127.0.0.1:9', 'bge-m3').embed(['x'])).rejects.toThrow(
    /ollama serve/,
  );
});

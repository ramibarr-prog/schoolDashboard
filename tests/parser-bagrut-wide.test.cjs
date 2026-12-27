/* =====================================================================
   parser-bagrut-wide.test.cjs – בדיקות יחידה לפורמט החדש של ציוני בגרות
   ממשו"ב (ייצוא שכבתי ללא פאנל ניהול), תאימות לאחור לפורמט המנהל
   והפורמט השטוח, ומיזוג שכבות יא/יב ללא דריסה או כפילויות.
   ===================================================================== */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const loadFile = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function createHarness() {
  const storage = new Map();
  const sheetsMap = new WeakMap();

  const XLSX = {
    read(buf) {
      const text = Buffer.from(buf).toString('utf8');
      const parsed = JSON.parse(text);
      const wb = { SheetNames: Object.keys(parsed), Sheets: {} };
      for (const name of wb.SheetNames) {
        const sheet = {};
        sheetsMap.set(sheet, parsed[name]);
        wb.Sheets[name] = sheet;
      }
      return wb;
    },
    utils: {
      sheet_to_json(sheet) {
        return sheetsMap.get(sheet) || [];
      }
    }
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Error,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Uint8Array,
    ArrayBuffer,
    TextDecoder,
    TextEncoder,
    XLSX,
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k)
    },
    window: null,
    document: null,
    addEventListener: () => {},
    dispatchEvent: () => true,
    CustomEvent: function CustomEvent(name, init) { this.type = name; this.detail = init && init.detail; }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  vm.runInContext(loadFile('js/config.js'), sandbox, { filename: 'js/config.js' });
  vm.runInContext(loadFile('js/parser.js'), sandbox, { filename: 'js/parser.js' });

  // Configure minimal in-memory config and skip async storage persistence
  const { Config, Util, Parser } = vm.runInContext('({ Config, Util, Parser })', sandbox);
  Config.data = Config.defaults();
  Config._cache = {
    masterRoster: {
      data: [
        { tz: '012345678', firstName: 'דנה', lastName: 'לוי', grade: 'יא', homeroom: 'יא2', track: 'רגילה' },
        { tz: '023456789', firstName: 'יואב', lastName: 'כהן', grade: 'יא', homeroom: 'יא3', track: 'רגילה' },
        { tz: '034567890', firstName: 'נועה', lastName: 'אברהם', grade: 'יב', homeroom: 'יב4', track: 'רגילה' },
        { tz: '045678901', firstName: 'איתי', lastName: 'מזרחי', grade: 'יב', homeroom: 'יב1', track: 'רגילה' }
      ]
    },
    bagrutData: null
  };
  Config._ignoredCache = new Set();
  Config._invalidateRoster();
  Config.requireEdit = () => null;
  Config._storePut = async () => ({ ok: true });

  const makeFile = (name, sheets) => {
    const json = JSON.stringify(sheets);
    const bytes = new TextEncoder().encode(json);
    return {
      name,
      async arrayBuffer() { return bytes.buffer; }
    };
  };

  return {
    sandbox,
    Config,
    Util,
    Parser,
    XLSX,
    makeFile
  };
}

async function run() {
  const { Config, Parser, XLSX, makeFile } = createHarness();

  // 1. New 3-line header format (no code on line 1, code in parens on line 2, no moed, "הגשה לבגרות")
  const headerNew = [
    "מס'", 'ת.ז', 'שם התלמיד', 'כיתה', 'עיר',
    'אזרחות -בחינה (הערכה חיצונית)\n(34225)\nהגשה לבגרות',
    'אזרחות -בחינה (הערכה חיצונית)\n(34225)\nבחינה',
    'אזרחות -בחינה (הערכה חיצונית)\n(34225)\nסופי',
    'היסטוריה (הערכה חיצונית)\n(22261)\nסופי',
    'ספרות (הערכה חיצונית)\n(8283)\nסופי',
    'חינוך תעבורתי\n(700181)\nסופי',
    'מתמטיקה (הערכה חיצונית)\n(35471)\nסופי'
  ];

  const yudBetSheet = [
    headerNew,
    [1, '034567890', 'נועה אברהם', 'יב4', 'תל אביב', 85, 90, 88, 'עבר', 'לא עבר', 'חסם', 'פסילה'],
    [2, '045678901', 'איתי מזרחי', 'יב1', 'חיפה', 80, 60, '', 72, '', '', ''],
    ['', '', 'ממוצע', '', '', 82.5, 75, 88, 72, '', '', '']
  ];

  const yudBetFile = makeFile('יב - ציוני בגרות.xlsx', { 'גיליון1': yudBetSheet });

  // detectWide & detectFileType
  assert.strictEqual(Parser.detectWide(yudBetSheet, 0), 'bagrut', 'detectWide must recognize new 3-line bagrut header');
  const wbYudBet = XLSX.read(await yudBetFile.arrayBuffer());
  const detected = Parser.detectFileType(wbYudBet);
  assert.strictEqual(detected.type, 'bagrut', 'detectFileType must classify new export as bagrut');
  assert.deepStrictEqual(Array.from(detected.grades), ['יב'], 'detectFileType must detect grade יב from merged כיתה column');

  // Ensure random 3-line header with parens on line 2 but non-bagrut line 3 is NOT detected as bagrut
  assert.strictEqual(
    Parser.detectWide([['ת.ז', 'שם', 'כותרת\n(12345)\nהערות כלליות']], 0),
    null,
    'detectWide must not misclassify non-bagrut 3-line headers'
  );

  // parseExcelFile on new format (יב)
  const parsedYudBet = await Parser.parseExcelFile(yudBetFile, 'bagrut');
  assert.strictEqual(parsedYudBet.wide, true, 'new format must be parsed as wide');
  assert.deepStrictEqual(Array.from(parsedYudBet.grades), ['יב'], 'grades must include יב');
  assert.strictEqual(parsedYudBet.rows.some(r => r.name === 'ממוצע'), false, 'summary row ממוצע must be skipped');

  const noa = parsedYudBet.rows.filter(r => r.tz === '034567890');
  const noaByCode = Object.fromEntries(noa.map(r => [r.code, r]));
  assert.strictEqual(noaByCode['34225'].subject, 'אזרחות -בחינה', 'subject should strip (הערכה חיצונית)');
  assert.strictEqual(noaByCode['34225'].submission, '85', 'הגשה לבגרות must map to submission');
  assert.strictEqual(noaByCode['34225'].exam, '90', 'בחינה must map to exam');
  assert.strictEqual(noaByCode['34225'].final, '88', 'סופי must map to final');
  assert.strictEqual(noaByCode['34225'].moed, '', 'missing moed must be empty string');
  assert.strictEqual(noaByCode['34225'].moedCode, '', 'missing moedCode must be empty string');
  assert.strictEqual(noaByCode['34225'].gradeKey, 'יב', 'gradeKey must parse from merged כיתה יב4');
  assert.strictEqual(noaByCode['34225'].classKey, 'יב4', 'classKey must parse from merged כיתה יב4');
  assert.strictEqual(noaByCode['34225'].cls.kind, 'num');
  assert.strictEqual(noaByCode['34225'].cls.num, 88);

  // Special values: עבר / לא עבר / חסם / פסילה
  assert.strictEqual(noaByCode['22261'].cls.kind, 'pass', 'עבר must classify as pass');
  assert.strictEqual(noaByCode['8283'].cls.kind, 'fail', 'לא עבר must classify as fail');
  assert.strictEqual(noaByCode['700181'].cls.kind, 'fail', 'חסם must classify as fail');
  assert.strictEqual(noaByCode['700181'].cls.block, true, 'חסם must set block: true');
  assert.strictEqual(noaByCode['35471'].cls.kind, 'fail', 'פסילה must classify as fail');

  // Derived weighted grade when final is blank (submission + exam present)
  const itai = parsedYudBet.rows.filter(r => r.tz === '045678901');
  const itaiCivics = itai.find(r => r.code === '34225');
  assert.strictEqual(itaiCivics.derived, true, 'submission + exam without final must derive score');
  assert.strictEqual(itaiCivics.cls.kind, 'num');

  // 2. Upload יא separately and verify upsertDataset merges without overwriting יב or duplicating יא
  const yudAlefSheet = [
    [
      "מס'", 'ת.ז', 'שם התלמיד', 'כיתה', 'עיר',
      'היסטוריה (הערכה חיצונית)\n(22261)\nהגשה לבגרות',
      'היסטוריה (הערכה חיצונית)\n(22261)\nבחינה',
      'היסטוריה (הערכה חיצונית)\n(22261)\nסופי'
    ],
    [1, '012345678', 'דנה לוי', 'יא2', 'רמת גן', 78, 82, 81],
    [2, '023456789', 'יואב כהן', 'יא3', 'תל אביב', 90, 94, 93],
    ['', '', 'ממוצע', '', '', 84, 88, 87]
  ];
  const yudAlefFile = makeFile('יא - ציוני בגרות.xlsx', { 'גיליון1': yudAlefSheet });
  const parsedYudAlef = await Parser.parseExcelFile(yudAlefFile, 'bagrut');
  assert.strictEqual(parsedYudAlef.rows.length, 2, 'יא should have 2 student rows (summary skipped)');

  const res1 = await Config.upsertDataset('bagrutData', Parser.slimRows('bagrut', parsedYudBet.rows), { fileName: yudBetFile.name });
  assert.strictEqual(res1.ok, true);
  const countAfterYudBet = res1.total;

  const res2 = await Config.upsertDataset('bagrutData', Parser.slimRows('bagrut', parsedYudAlef.rows), { fileName: yudAlefFile.name });
  assert.strictEqual(res2.ok, true);
  assert.strictEqual(res2.total, countAfterYudBet + 2, 'uploading יא after יב must keep all יב rows');
  const gradesInStore = new Set(Config.getRows('bagrutData').map(r => r.gradeKey));
  assert.ok(gradesInStore.has('יב') && gradesInStore.has('יא'), 'both יא and יב must coexist in bagrutData');

  // Re-upload יא with updated grade for דנה לוי and יואב כהן removed -> grade-scoped replace drops ghost row
  const yudAlefUpdatedSheet = [
    yudAlefSheet[0],
    [1, '012345678', 'דנה לוי', 'יא2', 'רמת גן', 88, 92, 91],
    [2, '023456789', 'יואב כהן', 'יא3', 'תל אביב', '', '', ''],
    yudAlefSheet[3]
  ];
  const parsedYudAlefUpdated = await Parser.parseExcelFile(makeFile('יא - ציוני בגרות.xlsx', { 'גיליון1': yudAlefUpdatedSheet }), 'bagrut');
  assert.deepStrictEqual(Array.from(parsedYudAlefUpdated.grades), ['יא'], 'grades must include יא even from students without grades');
  const res3 = await Config.upsertDataset('bagrutData', Parser.slimRows('bagrut', parsedYudAlefUpdated.rows), {
    fileName: 'יא - ציוני בגרות.xlsx',
    grades: parsedYudAlefUpdated.grades
  });
  assert.strictEqual(res3.ok, true);
  assert.strictEqual(res3.total, countAfterYudBet + 1, 're-uploading יא must replace all יא rows and drop deleted grades');
  const danaRows = Config.getRows('bagrutData').filter(r => r.tz === '012345678' && r.code === '22261');
  assert.strictEqual(danaRows.length, 1, 'דנה לוי must have exactly 1 row for 22261');
  assert.strictEqual(danaRows[0].cls.num, 91, 're-upload must update the score to 91');
  assert.strictEqual(Config.getRows('bagrutData').filter(r => r.tz === '023456789').length, 0, 'deleted grade for יואב כהן must be removed (no ghost row)');

  // 2b. Upload new-format יב over existing old-manager יא + יב (including moedCode & missing gradeKey)
  Config._cache.bagrutData = {
    data: [
      { tz: '012345678', gradeKey: 'יא', code: '22261', moed: 'קיץ', moedCode: '2026', cls: { kind: 'num', num: 80 } },
      { tz: '034567890', gradeKey: 'יב', code: '34225', moed: 'קיץ', moedCode: '2026', cls: { kind: 'num', num: 70 } },
      { tz: '045678901', gradeKey: '', code: '8283', moed: 'חורף', moedCode: '2025', cls: { kind: 'num', num: 65 } }
    ]
  };
  const resReplaceYudBet = await Config.upsertDataset('bagrutData', Parser.slimRows('bagrut', parsedYudBet.rows), {
    fileName: yudBetFile.name,
    grades: parsedYudBet.grades
  });
  assert.strictEqual(resReplaceYudBet.ok, true);
  const afterReplace = Config.getRows('bagrutData');
  assert.strictEqual(afterReplace.filter(r => r.tz === '012345678').length, 1, 'יא must remain untouched when יב is replaced');
  assert.strictEqual(afterReplace.filter(r => r.tz === '012345678')[0].moedCode, '2026', 'יא moedCode must stay intact');
  assert.strictEqual(afterReplace.filter(r => r.tz === '034567890' && r.moedCode === '2026').length, 0, 'old יב record with moedCode must be removed');
  assert.strictEqual(afterReplace.filter(r => r.tz === '045678901' && r.code === '8283').length, 0, 'old יב record with missing gradeKey must be removed via roster lookup');
  assert.strictEqual(afterReplace.filter(r => r.tz === '034567890' && r.code === '34225').length, 1, 'new יב record must exist without moed duplication');

  // 2c. Multi-grade manager file (יא + יב) replaces both grades cleanly
  const multiManagerSheet = [
    [
      'ת.ז', 'שם', 'שכבה', 'כיתה',
      'ספרות (008283)\nקיץ (2026)\nציון סופי'
    ],
    ['012345678', 'דנה לוי', 'יא', 'יא2', 95],
    ['034567890', 'נועה אברהם', 'יב', 'יב4', 89]
  ];
  const parsedMulti = await Parser.parseExcelFile(makeFile('ציון הגשה לבגרות, בחינה וסופי.xlsx', { 'גיליון1': multiManagerSheet }), 'bagrut');
  assert.deepStrictEqual(Array.from(parsedMulti.grades).sort(), ['יא', 'יב']);
  const resMulti = await Config.upsertDataset('bagrutData', Parser.slimRows('bagrut', parsedMulti.rows), {
    fileName: parsedMulti.fileName,
    grades: parsedMulti.grades
  });
  assert.strictEqual(resMulti.ok, true);
  assert.strictEqual(resMulti.total, 2, 'multi-grade manager file must cleanly replace both יא and יב');

  // 2d. Safety fallback: flat file with no detectable grade does NOT wipe existing bagrutData
  const unknownTzFlat = [
    ['ת.ז', 'שם', 'סמל שאלון', 'ציון סופי'],
    ['999999999', 'תלמיד חיצוני', '008283', 77]
  ];
  const parsedUnknownFlat = await Parser.parseExcelFile(makeFile('flat-no-grade.xlsx', { 'גיליון1': unknownTzFlat }), 'bagrut');
  const resFallback = await Config.upsertDataset('bagrutData', Parser.slimRows('bagrut', parsedUnknownFlat.rows), {
    fileName: parsedUnknownFlat.fileName,
    grades: parsedUnknownFlat.grades
  });
  assert.strictEqual(resFallback.ok, true);
  assert.strictEqual(resFallback.total, 3, 'flat file without any resolvable grade must fallback to targeted upsert and preserve existing rows');

  // 3. Backward compatibility: old manager 3-line format (code on line 1, moed on line 2, שנתי/בחינה/סופי)
  const oldManagerSheet = [
    [
      'ת.ז', 'שם', 'שכבה', 'כיתה',
      'ספרות (008283)\nקיץ (2026)\nציון שנתי',
      'ספרות (008283)\nקיץ (2026)\nציון בחינה',
      'ספרות (008283)\nקיץ (2026)\nציון סופי'
    ],
    ['034567890', 'נועה אברהם', 'יב', 'יב4', 70, 90, 80]
  ];
  assert.strictEqual(Parser.detectWide(oldManagerSheet, 0), 'bagrut', 'old manager format must still be detected as bagrut');
  const parsedOld = await Parser.parseExcelFile(makeFile('ציון הגשה לבגרות, בחינה וסופי.xlsx', { 'גיליון1': oldManagerSheet }), 'bagrut');
  assert.strictEqual(parsedOld.rows.length, 1);
  assert.strictEqual(parsedOld.rows[0].code, '8283');
  assert.strictEqual(parsedOld.rows[0].moed, 'קיץ');
  assert.strictEqual(parsedOld.rows[0].moedCode, '2026');
  assert.strictEqual(parsedOld.rows[0].submission, '70');
  assert.strictEqual(parsedOld.rows[0].exam, '90');
  assert.strictEqual(parsedOld.rows[0].final, '80');
  assert.strictEqual(parsedOld.rows[0].cls.num, 80);

  // 4. Backward compatibility: flat format
  const flatSheet = [
    ['ת.ז', 'שם', 'סמל שאלון', 'מועד', 'ציון סופי'],
    ['034567890', 'נועה אברהם', '008283', 'קיץ 2026', 84]
  ];
  const parsedFlat = await Parser.parseExcelFile(makeFile('bagrut-flat.xlsx', { 'גיליון1': flatSheet }), 'bagrut');
  assert.strictEqual(parsedFlat.wide, undefined, 'flat format must not be flagged as wide');
  assert.strictEqual(parsedFlat.rows.length, 1);
  assert.strictEqual(parsedFlat.rows[0].code, '8283');
  assert.strictEqual(parsedFlat.rows[0].moed, 'קיץ 2026');
  assert.strictEqual(parsedFlat.rows[0].cls.num, 84);

  console.log('PASS parser-bagrut-wide: new 3-line headers, הגשה לבגרות, summary skip, special values, יא/יב merge & dedupe, old/flat backward compatibility');
}

run().catch(err => {
  console.error('FAIL parser-bagrut-wide:', err);
  process.exit(1);
});

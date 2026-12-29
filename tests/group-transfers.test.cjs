'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', 'js', name), 'utf8');
const events = [];
const config = { rules: () => { throw new Error('Transfers must not depend on configured subjects'); } };
Object.defineProperty(config, 'data', { get() { throw new Error('Transfers must not read Config.data'); } });
const context = vm.createContext({ console, Config: config, URLSearchParams, navigator: { onLine: true },
  window: { innerWidth: 500, dispatchEvent: event => events.push(event) }, location: { search: '' },
  CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } }
});
vm.runInContext(read('config.js').split('const RULES_VERSION')[0] + '\n' + read('parser.js') +
  '\n' + read('groupTransfers.js') + '\nthis.api = GroupTransfers; this.util = Util;', context);
const { api, util } = context;
for (const [raw, expected] of [
  [{ groupId: 13 }, '13'],
  [{ groupCode: ' 0014 ' }, '0014'],
  [{ groupNum: '15', groupId: '16', groupName: 'קבוצה [17]' }, '15'],
  [{ groupName: 'אזרחות יא3 רמי בר [13]' }, '13'],
  [{ rawGroupName: 'אזרחות [14]', name: 'תווית נקייה' }, '14'],
  [{ name: 'אזרחות [15]' }, '15'],
  ['אזרחות [13]', '13'],
  [{ groupId: 'internal-13', groupName: 'מתמטיקה 5 יח"ל יא3' }, '13'],
  [{ id: 'grp_13' }, '13'],
  [{ id: '0013' }, '0013'],
  [{ groupId: 'grp_99', groupName: 'מתמטיקה יא3 [13]' }, '13'],
  [{ groupId: '999', rawGroupName: 'מתמטיקה [13]' }, '13'],
  [{ groupName: 'מתמטיקה 5 יח"ל יא3', grade: 'יא', homeroom: 'יא3' }, ''],
  [{ groupId: 'יא3' }, ''],
  [{ id: 'י-1' }, ''],
  [{ id: 'opaque-key', groupName: 'קבוצת בוקר' }, ''],
  [null, '']
]) assert.equal(api.extractGroupNumber(raw), expected, 'Group numbers must prefer explicit codes/raw names before numeric identifiers');
for (const field of ['groupNum', 'num', 'groupNumber', 'code', 'groupCode']) {
  assert.equal(api.extractGroupNumber({ [field]: 13, groupId: 'grp_99', groupName: 'קבוצה [24]' }), '13',
    'Dedicated numeric aliases must take precedence: ' + field);
}
const roster = [
  { tz: '123', firstName: 'נועם', lastName: 'כהן', grade: 'יא', homeroom: 'יא1', className: 'קואלה' },
  { tz: '456', firstName: 'דנה', lastName: 'לוי', grade: 'יב', homeroom: 'יב1', className: 'זיקית' }
];
const row = (groupId, subject, teacher, gradeKey = 'יא', tz = '123') =>
  ({ tz, groupId, groupName: `${subject} ${gradeKey}1 ${teacher} [${groupId}]`, subject, teacher, gradeKey });
const rows = [row('1', 'מתמטיקה', 'מורה א'), row('2', 'מתמטיקה', 'מורה ב', 'יא', '456'),
  row('3', 'אנגלית', 'מורה ג'), row('4', 'אנגלית', 'מורה ד', 'יא', '456'),
  row('5', 'ספרות', 'מורה ה', 'יא', '456'), row('6', 'ספרות', 'מורה ו'),
  { groupId: '7', groupName: 'היסטוריה', isTeacher: true, firstName: 'מורה', lastName: 'ז', gradeKey: 'יב' }];
const portal = api.buildPortal(roster, rows, 1234);
assert.equal(api.sid('123'), api.sid('000000123'));
assert.notEqual(api.sid('123'), api.sid('456'));
assert.match(api.sid('123'), /^s[0-9a-f]{16}$/);
assert.notEqual(api.sid('123'), api.legacyFnvSid('123'), 'Public sid must be random opaque, never reversible FNV-1a');
assert.notEqual(api.sid('456'), api.legacyFnvSid('456'), 'Public sid must be random opaque, never reversible FNV-1a');
assert.equal(portal.index.updatedAt, portal.privateMap.updatedAt);
assert.equal(portal.privateMap.tzMap[api.sid('123')], '000000123');
assert.equal(Object.keys(portal.privateMap.tzMap).length, 2);
assert(!JSON.stringify(portal.index).includes('000000123'));
assert(!JSON.stringify(portal.index).includes(api.legacyFnvSid('123')), 'transferPortal/index must not contain FNV-1a hash of tz');
assert(!JSON.stringify(portal.index).includes(api.legacyFnvSid('456')), 'transferPortal/index must not contain FNV-1a hash of tz');
assert(!JSON.stringify(portal.index).includes('"tz"'));
assert(!JSON.stringify(portal.index).includes('score'));
// Migration from legacy FNV-1a tzMap: public portal gets random opaque keys while privateMap retains legacy key so open requests verify
const legacyHash123 = api.legacyFnvSid('123');
const migratedPortal = api.buildPortal(roster, rows, 5678, null, '', { [legacyHash123]: '000000123' });
const migratedStu = migratedPortal.index.students.find(s => migratedPortal.privateMap.tzMap[s.sid] === '000000123');
assert.ok(migratedStu && migratedStu.sid !== legacyHash123, 'Migrated portal must issue non-FNV-1a opaque sid');
assert(!JSON.stringify(migratedPortal.index).includes(legacyHash123), 'Migrated transferPortal/index must not leak legacy FNV-1a sid');
assert.equal(migratedPortal.privateMap.tzMap[legacyHash123], '000000123', 'privateMap must retain legacy key for in-flight open requests');
assert.equal(api.verify({ sid: legacyHash123, status: 'pending', action: 'add', fromGroupKey: '', toGroupKey: '1' }, migratedPortal.privateMap.tzMap, rows), 'applied');
assert.equal(api.verify({ sid: migratedStu.sid, status: 'pending', action: 'add', fromGroupKey: '', toGroupKey: '1' }, migratedPortal.privateMap.tzMap, rows), 'applied');
const student = portal.index.students.find(s => s.sid === api.sid('123'));
assert.equal(student.homeroomLabel, 'קואלה');
assert.deepEqual(Array.from(student.groupKeys), ['1', '3', '6']);
assert(portal.index.groups.find(g => g.key === '2').displayLabel.includes('מורה ב'));
assert.equal(portal.index.groups.find(g => g.key === '7').teacher, 'מורה ז');
assert.equal(portal.index.groups.find(g => g.key === '7').groupNum, '7',
  'Portal groups must preserve a numeric group code even without brackets in their name');
const numberedPortal = api.buildPortal(roster, [
  { ...row('source-key', 'מתמטיקה', 'מורה א'), groupCode: '13', groupName: 'מתמטיקה יא1 מורה א [13]' },
  { ...row('target-key', 'מתמטיקה', 'מורה ב', 'יא', '456'), groupName: 'מתמטיקה יא1 מורה ב [24]' },
  { groupId: 'unknown-key', groupName: 'קבוצת בוקר' }
]);
assert.deepEqual(Array.from(numberedPortal.index.groups, g => [g.key, g.groupNum]),
  [['source-key', '13'], ['target-key', '24'], ['unknown-key', '']],
  'Shahaf numbers must be separate from internal keys, with an empty value when unavailable');
const numberedStudent = numberedPortal.index.students.find(s => s.sid === student.sid);
const numberedRequest = api.normalize(numberedStudent, ['source-key'], ['target-key'],
  numberedPortal.index.groups, 'שם מורה', 'anonymous')[0];
assert.deepEqual([numberedRequest.fromGroupNum, numberedRequest.toGroupNum], ['13', '24']);
assert(!numberedRequest.toGroupName.includes('[24]'), 'Group numbers must not leak back into teacher-facing labels');
assert.equal(api.normalize(numberedStudent, [], ['unknown-key'], numberedPortal.index.groups,
  'שם מורה', 'anonymous')[0].toGroupNum, '', 'Unavailable group numbers must remain empty strings');
const delayedName = api.buildPortal(roster, [
  { tz: '123', groupId: '999' },
  { tz: '456', groupId: '999', groupName: 'מתמטיקה יא1 מורה ב [13]' }
]).index.groups[0];
assert.equal(delayedName.groupNum, '13', 'Numeric identifiers must not shadow a raw number supplied by a later membership row');
const compositeName = 'אזרחות יא3-יא4 רמי בר [13]';
const animalNames = { 'י1': 'דולפין', 'י4': 'אריה', 'יא3': 'תמנון', 'יא4': 'נשר', 'יב2': 'ינשוף',
  'יא5': 'שחף', 'יב5': 'צבי', 'יב6': 'פנדה' };
const labelRoster = Object.entries(animalNames).map(([homeroom, className], i) => ({
  tz: String(1000 + i), homeroom, className, grade: util.parseClass('', homeroom).gradeKey
}));
const compositeGroup = api.buildPortal(labelRoster, [{ groupId: '13', groupName: compositeName }]).index.groups[0];
assert.equal(compositeGroup.displayLabel, 'אזרחות · תמנון–נשר · רמי בר',
  'Portal labels must use supplied raw roster class names and strip internal IDs/duplicates');
assert.equal(compositeGroup.key, '13', 'Human labels must not alter group identifiers');
config.getHomeroomDisplayName = key => animalNames[key] || key;
for (const quote of ['"', '״', "'", '׳', '“', '”', '‘', '’']) {
  assert.equal(api.formatGroupHumanLabel(`אזרחות י${quote}א5-י${quote}ב5 רמי בר [16]`),
    'אזרחות · שחף–צבי · רמי בר', 'Quoted class ranges must use Config animal names: ' + quote);
  assert.equal(api.formatClassLabels(`י${quote}ב6`), 'פנדה', 'Quoted single classes must use Config animal names');
}
assert.equal(api.buildPortal(labelRoster, [{ groupId: '16', groupName: 'אזרחות י״א5-י״ב5 רמי בר [16]' }])
  .index.groups[0].displayLabel, 'אזרחות · שחף–צבי · רמי בר',
  'Portal construction must normalize quoted classes before parsing the group label');
assert.equal(api.formatGroupHumanLabel('אזרחות · אזרחות יא3-יא4 רמי בר [13] · רמי בר'),
  'אזרחות · תמנון–נשר · רמי בר', 'Legacy composed labels must be cleaned for desktop display');
assert.equal(api.buildPortal(labelRoster, [{
  groupId: '14', groupName: 'אזרחות י-1-י4 רמי בר [14]', subject: 'אזרחות', teacher: 'רמי בר'
}]).index.groups[0].displayLabel, 'אזרחות · דולפין–אריה · רמי בר',
  'Hyphens inside individual class codes must not be mistaken for range separators');
assert.equal(api.formatGroupHumanLabel('אזרחות יב2 רמי בר [15]'), 'אזרחות · ינשוף · רמי בר');
assert.equal(api.formatClassLabels('יא3, יב2 ו טכנאי3'), 'תמנון, ינשוף ו טכנאי3',
  'Only whole class tokens should be replaced');
assert.equal(api.formatClassLabels('יא9'), 'יא9', 'An unknown animal name must not be invented');
assert.equal(api.formatGroupHumanLabel(compositeGroup, { includeTeacher: false }), 'אזרחות · תמנון–נשר',
  'Mobile main title must omit the teacher shown in its subtitle');
assert.equal(api.buildGroupDisplayLabel({ key: '13', name: 'אזרחות יא3-יא4 [13]', subject: 'אזרחות', teacher: 'רמי בר' }),
  'אזרחות · תמנון–נשר · רמי בר', 'Missing teacher must still be included');
assert.equal(api.buildGroupDisplayLabel({ key: '13', name: 'קבוצת בוקר רמי בר', subject: 'אזרחות', teacher: 'רמי בר' }),
  'אזרחות · קבוצת בוקר · רמי בר', 'Missing subject must still be included');
assert.equal(api.buildGroupDisplayLabel({ key: '13', name: 'תנ״ך   יא3 מורה א', subject: 'תנ"ך', teacher: 'מורה א' }),
  'תנ"ך · תמנון · מורה א', 'Quotes and spacing must not introduce duplicate labels');
assert.equal(api.buildPortal(roster, [{ tz: '123', groupId: '8', groupName: 'אנגלית 5 יח"ל מורה א [8]' }])
  .index.groups[0].subject, 'אנגלית 5 יח"ל');
const normalize = (from, to) => api.normalize(student, from, to, portal.index.groups, 'שם מורה', 'anonymous');
assert.equal(api.normalize({ ...student, groupKeys: ['13'] }, ['13'], [],
  [{ ...compositeGroup, displayLabel: `אזרחות · ${compositeName} · רמי בר` }], 'שם מורה', 'anonymous')[0].fromGroupName,
  'אזרחות · תמנון–נשר · רמי בר', 'Request labels must be cleaned even when the portal still has an old displayLabel');
delete config.getHomeroomDisplayName;
assert.equal(api.normalize({ ...student, groupKeys: ['13'] }, ['13'], [], [compositeGroup], 'שם מורה', 'anonymous')[0].fromGroupName,
  'אזרחות · תמנון–נשר · רמי בר', 'Anonymous submission must retain animal names without private roster data');
config.getHomeroomDisplayName = key => animalNames[key] || key;
assert.equal(normalize([], ['2'])[0].action, 'add');
assert.equal(normalize(['1'], [])[0].action, 'remove');
assert.equal(normalize(['1'], ['5'])[0].action, 'swap');
assert.deepEqual([normalize([], ['2'])[0].fromGroupNum, normalize([], ['2'])[0].toGroupNum], ['', '2']);
assert.deepEqual([normalize(['1'], [])[0].fromGroupNum, normalize(['1'], [])[0].toGroupNum], ['1', '']);
const legacyGroups = portal.index.groups.map(({ groupNum, ...group }) => group);
const legacyRequest = api.normalize(student, ['1'], ['2'], legacyGroups, 'שם מורה', 'anonymous')[0];
assert.deepEqual([legacyRequest.fromGroupNum, legacyRequest.toGroupNum], ['1', '2'],
  'An older index can still recover numbers from its raw group names or identifiers');
context.Store = { groups: new Map([
  ['1', { groupId: '1', name: 'מתמטיקה [13]' }],
  ['2', { groupId: '2', code: 24 }]
]) };
const localGroupsBefore = JSON.stringify([...context.Store.groups]);
const cleanLegacyGroups = legacyGroups.map(group => ({ ...group, name: group.displayLabel }));
const fallbackRequest = api.normalize(student, ['1'], ['2'], cleanLegacyGroups, 'שם מורה', 'anonymous')[0];
assert.deepEqual([fallbackRequest.fromGroupNum, fallbackRequest.toGroupNum], ['13', '24'],
  'Missing index numbers must be completed from Store.groups before identifier fallbacks');
assert.equal(JSON.stringify([...context.Store.groups]), localGroupsBefore, 'Number lookup must not change Store groups');
assert.deepEqual([normalize([], ['2'])[0].fromGroupNum, normalize([], ['2'])[0].toGroupNum], ['', '2'],
  'A present index number must take precedence over local fallback data');
delete context.Store;
const multiple = normalize(['1', '3', '6'], ['4', '2']);
assert.deepEqual(Array.from(multiple, r => [r.action, r.fromGroupKey, r.toGroupKey]),
  [['swap', '1', '2'], ['swap', '3', '4'], ['remove', '6', '']]);
assert.equal(normalize(['1'], ['2', '5'])[1].action, 'add');
const levelGroups = portal.index.groups.map(g => ({ ...g, subject: g.key === '3' ? 'אנגלית 5 יח"ל' :
  g.key === '4' ? 'אנגלית 4 יח"ל' : g.subject }));
assert.deepEqual(Array.from(api.normalize(student, ['1', '3'], ['4', '2'], levelGroups, 'שם מורה', 'anonymous'),
  r => r.action), ['swap', 'swap'], 'Subject pairing must survive changes in study level');
assert.throws(() => normalize([], []), /לפחות/);
assert.throws(() => normalize(['2'], []), /השיבוצים/);
assert.throws(() => normalize([], ['1']), /השיבוצים/);
assert.throws(() => normalize([], ['missing']), /אינה קיימת/);
const request = { ...normalize(['1'], ['2'])[0], id: 'swap' };
const verify = (r, incoming) => api.verify(r, portal.privateMap.tzMap, incoming);
assert.equal(verify(request, [row('2', 'מתמטיקה', 'מורה ב')]), 'applied');
assert.equal(verify(request, [row('1', 'מתמטיקה', 'מורה א'), row('2', 'מתמטיקה', 'מורה ב')]), 'applied',
  'Destination membership must apply a swap even when source membership remains');
assert.equal(verify({ ...request, status: 'partial' }, [row('1', 'מתמטיקה', 'מורה א')]), 'pending');
assert.equal(verify({ ...request, status: 'partial' }, [row('1', 'מתמטיקה', 'מורה א'), row('2', 'מתמטיקה', 'מורה ב')]), 'applied',
  'Legacy partial requests must be eligible for direct completion');
assert.equal(verify({ ...request, status: 'applied' }, []), null);
assert.equal(verify({ ...request, status: 'cancelled' }, []), null);
assert.equal(verify(normalize([], ['2'])[0], [row('2', 'מתמטיקה', 'מורה ב')]), 'applied');
assert.equal(verify(normalize(['1'], [])[0], []), 'applied');
assert.equal(verify({ ...request, sid: 'unknown' }, []), null);
assert.equal(verify({ ...normalize(['1'], [])[0], sid: 'toString' }, []), null);
assert.equal(api.mobile('?mode=transfer', 1400), true);
assert.equal(api.mobile('?mode=full', 320), false);
assert.equal(api.mobile('', 768), true);
assert.equal(api.mobile('', 769), false);
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
assert(!read('views\\transferView.js').includes('רענון אינדקס'), 'Manual index refresh must not appear in the interface');
for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
const lockSource = html.slice(html.indexOf('function lockPageScroll()'),
  html.indexOf('[window, document.body, document.getElementById(\'appShell\')]'));
let scrollCalls = 0, transferMode = true;
const lockContext = vm.createContext({
  window: { innerWidth: 1400, scrollY: 100, scrollTo: () => { scrollCalls++; } },
  document: { documentElement: { classList: { contains: () => transferMode }, scrollTop: 100 },
    body: { scrollTop: 100 }, getElementById: () => ({ scrollTop: 100, scrollLeft: 0 }) }
});
vm.runInContext(lockSource + '\nlockPageScroll();', lockContext);
assert.equal(scrollCalls, 0, 'Explicit transfer mode must allow scrolling on wide screens');
transferMode = false;
vm.runInContext('lockPageScroll();', lockContext);
assert.equal(scrollCalls, 1, 'Full desktop must retain its scroll lock');

{
  const listeners = {}, stopped = [], updates = [], errors = [];
  const listen = key => ({ onSnapshot(next, error) {
    listeners[key] = { next, error };
    return () => stopped.push(key);
  } });
  const liveDb = { collection(name) {
    assert.equal(name, 'groupTransfers');
    return {
      where(field, op, values) {
        assert.deepEqual([field, op, Array.from(values)], ['status', 'in', ['pending', 'partial']]);
        return listen('open');
      },
      orderBy(field, direction) {
        assert.deepEqual([field, direction], ['createdAt', 'desc']);
        return { limit(count) { assert.equal(count, 120); return listen('recent'); } };
      }
    };
  } };
  const doc = (id, status, time) => ({ id, data: () => ({ status, createdAt: { toMillis: () => time } }) });
  const open = Array.from({ length: 180 }, (_, i) =>
    doc('open-' + i, i >= 175 ? 'partial' : 'pending', i < 50 ? 2000 - i : 200 - i));
  const closed = Array.from({ length: 70 }, (_, i) => doc('closed-' + i, i % 2 ? 'cancelled' : 'applied', 1000 - i));
  const stop = api.watchTransferRequests(liveDb, requests => updates.push(requests), error => errors.push(error));
  listeners.recent.next({ docs: [...open.slice(0, 50), ...closed] });
  assert.equal(updates.length, 0, 'Wait for both initial snapshots before displaying a list');
  listeners.open.next({ docs: open });
  const merged = updates.at(-1);
  assert.equal(merged.filter(item => item.status === 'pending').length, 175);
  assert.equal(merged.filter(item => item.status === 'partial').length, 5, 'Legacy open requests must not be limited');
  assert.deepEqual(Array.from(merged.filter(item => ['applied', 'cancelled'].includes(item.status)), item => item.id),
    closed.slice(0, 50).map(item => item.id), 'Only the 50 newest closed records from the recent window are retained');
  assert.equal(new Set(merged.map(item => item.id)).size, 230, 'Merged snapshots must not duplicate IDs');
  assert(merged.every((item, i) => !i || merged[i - 1].createdAt.toMillis() >= item.createdAt.toMillis()),
    'Merged requests must be sorted newest first');
  listeners.recent.next({ docs: [doc('open-0', 'applied', 2000), ...open.slice(1, 50), ...closed] });
  assert.equal(updates.at(-1).filter(item => item.id === 'open-0').length, 1);
  assert.equal(updates.at(-1).find(item => item.id === 'open-0').status, 'pending',
    'A stale open snapshot wins over a concurrently updated history entry');
  assert.equal(updates.at(-1).filter(item => ['applied', 'cancelled'].includes(item.status)).length, 50,
    'A duplicate open entry must not consume one of the history slots');
  listeners.open.next({ docs: open.slice(1) });
  assert.equal(updates.at(-1).find(item => item.id === 'open-0').status, 'applied');
  assert.equal(updates.at(-1).filter(item => ['applied', 'cancelled'].includes(item.status)).length, 50);
  stop(); stop();
  assert.deepEqual(stopped.sort(), ['open', 'recent'], 'Unsubscribe stops both listeners exactly once');
  const published = updates.length;
  listeners.open.next({ docs: [] }); listeners.recent.error(new Error('late error'));
  assert.equal(updates.length, published); assert.equal(errors.length, 0, 'Unsubscribed listeners cannot update or report errors');

  const failStop = api.watchTransferRequests(liveDb, requests => updates.push(requests), error => errors.push(error));
  listeners.open.next({ docs: open });
  listeners.recent.error(new Error('history unavailable'));
  assert.equal(errors.at(-1).message, 'history unavailable');
  assert.equal(stopped.length, 4, 'Failure stops both listeners');
  listeners.recent.next({ docs: closed });
  assert.equal(updates.length, published, 'A partial list must not replace an error');
  failStop();
}

const storage = read('storage.js');
vm.runInContext(storage.slice(storage.indexOf('const CloudSync = {'), storage.lastIndexOf('CloudSync.init();')) +
  '\nthis.cloud = CloudSync;', context);
const cloud = context.cloud;
const docs = new Map(), writes = [];
let generatedId = 0;
const db = {
  collection(name) {
    return {
      doc(id = `submitted-${++generatedId}`) { return { path: `${name}/${id}`, id }; },
      where(field, op, statuses) {
        assert.equal(field, 'status'); assert(['in', '=='].includes(op));
        return { get: async () => ({ docs: [...docs].filter(([key, value]) =>
          key.startsWith('groupTransfers/') && (op === 'in' ? statuses.includes(value.status) : statuses === value.status))
          .map(([key, value]) => ({ ref: { path: key }, id: key.split('/')[1], data: () => value })) }) };
      }
    };
  },
  batch() {
    const pending = [];
    return { set: (ref, value) => pending.push([ref.path, value]), commit: async () => {
      for (const [key, value] of pending) docs.set(key, value);
    } };
  },
  async runTransaction(fn) {
    await fn({ get: async ref => ({ exists: docs.has(ref.path), data: () => docs.get(ref.path) }),
      update: (ref, patch) => { writes.push(ref.path); docs.set(ref.path, { ...docs.get(ref.path), ...patch }); } });
  }
};
config.getRosterEntry = () => ({ data: roster });
let currentRows = [row('2', 'מתמטיקה', 'מורה ב'), row('1', 'מתמטיקה', 'מורה א')];
config.getRows = () => currentRows;
config.getDataset = () => ({ data: currentRows });
cloud._firebase = { db, serverTimestamp: () => 'server-time' };
cloud._identity = { uid: 'staff', email: 'staff@example.test' };
docs.set('groupTransfers/swap', request);
docs.set('groupTransfers/add', { ...normalize([], ['2'])[0], id: 'add' });
docs.set('groupTransfers/remove', { ...normalize(['6'], [])[0], id: 'remove' });
docs.set('groupTransfers/done', { ...request, id: 'done', status: 'applied' });
docs.set('groupTransfers/cancelled', { ...request, id: 'cancelled', status: 'cancelled' });
docs.set('groupTransfers/legacy', { ...request, id: 'legacy', status: 'partial' });
(async () => {
  await cloud.refreshTransferPortal({ verify: true });
  assert.equal(docs.get('groupTransfers/swap').status, 'applied');
  assert.equal(docs.get('groupTransfers/legacy').status, 'applied');
  assert.equal(docs.get('groupTransfers/add').status, 'applied');
  assert.equal(docs.get('groupTransfers/remove').appliedAt, 'server-time');
  assert.equal(writes.length, 4);
  await cloud.refreshTransferPortal({ verify: true });
  assert.equal(writes.length, 4, 'Unchanged statuses must not be written');
  currentRows = [row('2', 'מתמטיקה', 'מורה ב')];
  await cloud.refreshTransferPortal({ verify: true });
  assert.equal(docs.get('groupTransfers/swap').status, 'applied');
  assert.equal(writes.length, 4);
  assert.equal(docs.get('groupTransfers/done').status, 'applied');
  assert.equal(docs.get('groupTransfers/cancelled').status, 'cancelled');
  assert(docs.has('transferPortal/index') && docs.has('transferPrivate/tzMap'));
  docs.set('groupTransfers/late', { ...request, id: 'late' });
  cloud._engine = { main: { dirty: true }, tracking: { dirty: false } };
  cloud._batchActive = true; cloud._transferImport = true; cloud._transferGroupsChanged = true;
  cloud.pushCloudState = async () => { throw new Error('main sync failed'); };
  await assert.rejects(cloud.endBatch(), /main sync failed/);
  assert.equal(docs.get('groupTransfers/late').status, 'applied',
    'Transfer verification must remain independent of main state sync failure');
  cloud._firebase.auth = { currentUser: { uid: 'staff' } };
  await cloud.submitTransfers([numberedRequest]);
  const saved = docs.get('groupTransfers/submitted-1');
  assert.deepEqual([saved.fromGroupNum, saved.toGroupNum], ['13', '24'],
    'Firestore submission must persist the selected index group numbers');
  assert.deepEqual([saved.fromGroupKey, saved.toGroupKey], ['source-key', 'target-key'],
    'Persisting group numbers must not replace the keys used by automatic verification');
  await cloud.submitTransfers([fallbackRequest]);
  const savedFallback = docs.get('groupTransfers/submitted-2');
  assert.deepEqual([savedFallback.fromGroupNum, savedFallback.toGroupNum], ['13', '24'],
    'Firestore submission must persist the completed Store fallback numbers as strings');
  context.CloudSync = cloud;
  context.Store = { groups: new Map([
    ['source-key', { groupId: 'source-key', name: 'מתמטיקה יא1 [13]', subject: 'מתמטיקה' }],
    ['target-key', { groupId: 'target-key', groupCode: '24', name: 'מתמטיקה יא1', subject: 'מתמטיקה' }],
    ['third-key', { groupId: 'third-key', name: 'אנגלית יא1 [35]', subject: 'אנגלית' }]
  ]) };
  cloud._firebase.auth.currentUser = { uid: 'staff', displayName: 'רכזת שכבה', email: 'staff@example.test' };
  const anomaly = { sid: api.sid('789'), studentName: 'חניך בדיקה', homeroomLabel: 'כיתת בדיקה',
    action: 'swap', subject: 'מתמטיקה', fromGroup: { key: 'source-key', name: 'שם נקי' }, toGroup: 'target-key',
    unexpected: 'must not be persisted' };
  const count = () => [...docs.keys()].filter(key => key.startsWith('groupTransfers/submitted-')).length;
  const before = count();
  const [created, concurrent] = await Promise.all([api.createFromAnomaly(anomaly), api.createFromAnomaly(anomaly)]);
  assert.equal(created, concurrent, 'Concurrent clicks must reuse the in-flight submission');
  assert.equal(count(), before + 1);
  const savedAnomaly = docs.get(`groupTransfers/submitted-${generatedId}`);
  assert.deepEqual([savedAnomaly.fromGroupNum, savedAnomaly.toGroupNum], ['13', '24']);
  assert.equal(savedAnomaly.teacherName, 'רכזת שכבה');
  assert.equal(savedAnomaly.action, 'swap');
  assert.equal(savedAnomaly.sid, anomaly.sid);
  assert.equal(savedAnomaly.createdByUid, 'staff');
  const rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
  const allowedFields = [...rules.slice(rules.indexOf('match /groupTransfers/'))
    .match(/hasOnly\(\[([\s\S]*?)\]\)/)[1].matchAll(/'([^']+)'/g)].map(match => match[1]).sort();
  assert.deepEqual(Object.keys(savedAnomaly).sort(), allowedFields,
    'Anomaly submission must use only the existing Firestore create allowlist, without subject or anomaly metadata');
  assert(api.findOpenRequestFor(anomaly.sid, 'מתמטיקה', 'source-key'));
  assert(api.findOpenRequestFor(anomaly.sid, 'מתמטיקה 5 יח"ל'));
  assert.equal(api.findOpenRequestFor(anomaly.sid, 'אנגלית', 'third-key'), null,
    'A different group must not be blocked by another subject request');
  await api.createFromAnomaly(anomaly);
  assert.equal(count(), before + 1, 'Server pending requests must prevent resubmission even without a listener');
  const pendingId = `groupTransfers/submitted-${generatedId}`;
  docs.set(pendingId, { ...savedAnomaly, status: 'cancelled' });
  cloud._firebase.auth.currentUser.displayName = '';
  const added = await api.createFromAnomaly({ ...anomaly, action: 'add', fromGroup: null });
  assert.equal(added.teacherName, 'staff@example.test');
  assert.equal(added.action, 'add');
  assert.deepEqual([added.fromGroupNum, added.toGroupNum], ['', '24']);
  cloud._teamNames = { 'staff@example.test': 'רמי בר' };
  const byTeamName = await api.createFromAnomaly({ ...anomaly, sid: api.sid('790'), action: 'add', fromGroup: null });
  assert.equal(byTeamName.teacherName, 'רמי בר', 'prepareAnomaly must prefer CloudSync.currentUserDisplayName() over raw email');
  cloud._teamNames = {};
  cloud._firebase.auth.currentUser.email = '';
  const removed = await api.createFromAnomaly({ ...anomaly, subject: 'אנגלית', action: 'remove',
    fromGroup: 'third-key', toGroup: null });
  assert.equal(removed.teacherName, 'בקרת שיבוצים');
  assert.deepEqual([removed.fromGroupNum, removed.toGroupNum], ['35', '']);
  await assert.rejects(api.createFromAnomaly({ ...anomaly, sid: 'raw-id' }), /תקינים/);
  await assert.rejects(api.createFromAnomaly({ ...anomaly, fromGroup: 'not-found' }), /אינה קיימת/);
  context.navigator.onLine = false;
  await assert.rejects(api.createFromAnomaly(anomaly), /חיבור לרשת/);
  context.navigator.onLine = true;
  const commit = db.batch;
  db.batch = () => ({ set() {}, commit: async () => { throw new Error('write rejected'); } });
  await assert.rejects(api.createFromAnomaly({ ...anomaly, sid: api.sid('999') }), /write rejected/);
  assert.equal(api.findOpenRequestFor(api.sid('999'), 'מתמטיקה'), null,
    'Failed writes must not look like successfully queued requests');
  db.batch = commit;
  await api.createFromAnomaly({ ...anomaly, sid: api.sid('999') });
  assert(api.findOpenRequestFor(api.sid('999'), 'מתמטיקה'), 'Failed submission must release the lock for retry');
  const majorSid = api.sid('1000');
  const majorInputs = ['source-key', 'target-key'].map(toGroup => ({ ...anomaly, sid: majorSid,
    action: 'add', fromGroup: null, toGroup }));
  const batchBefore = count();
  db.batch = () => ({ set() {}, commit: async () => { throw new Error('batch rejected'); } });
  await assert.rejects(api.createFromAnomalyBatch(majorInputs, ['source-key', 'target-key']), /batch rejected/);
  assert.equal(count(), batchBefore, 'A failed multi-group commit must not save any partial request');
  db.batch = commit;
  const [batchResult, concurrentBatch] = await Promise.all([
    api.createFromAnomalyBatch(majorInputs, ['source-key', 'target-key']),
    api.createFromAnomalyBatch(majorInputs, ['source-key', 'target-key'])
  ]);
  assert.equal(batchResult, true);
  assert.equal(concurrentBatch, true, 'Concurrent submissions reuse the same atomic batch');
  assert.equal(count(), batchBefore + 2, 'Same-subject groups must create two requests atomically');
  for (const id of [generatedId - 1, generatedId]) {
    assert.deepEqual(Object.keys(docs.get(`groupTransfers/submitted-${id}`)).sort(), allowedFields,
      'Each batched request must retain the existing Firestore allowlist');
  }
  assert(api.findOpenRequestFor(majorSid, 'מתמטיקה', 'source-key'));
  assert(api.findOpenRequestFor(majorSid, 'מתמטיקה', 'target-key'));
  assert.equal(await api.createFromAnomalyBatch(majorInputs, ['source-key', 'target-key']), false);
  assert.equal(count(), batchBefore + 2, 'An existing pending major request prevents another batch');
  const mixedInputs = majorInputs.map(item => ({ ...item, sid: api.sid('1001') }));
  const mixedBefore = count();
  const [singleResult, blockedBatch] = await Promise.all([
    api.createFromAnomaly(mixedInputs[0]),
    api.createFromAnomalyBatch(mixedInputs, ['source-key', 'target-key'])
  ]);
  assert.equal(singleResult.toGroupKey, 'source-key');
  assert.equal(blockedBatch, false, 'A batch waits for an in-flight single request and rechecks the server');
  assert.equal(count(), mixedBefore + 1, 'Mixed in-flight actions must not create duplicate requests');
  const crossSubject = [
    { ...majorInputs[0], sid: api.sid('1002') },
    { ...majorInputs[0], sid: api.sid('1002'), subject: 'אנגלית', toGroup: 'third-key' }
  ];
  const crossBefore = count();
  assert.equal(await api.createFromAnomalyBatch(crossSubject, ['source-key', 'target-key', 'third-key']), true);
  assert.equal(count(), crossBefore + 2, 'One batch accepts selected groups from different subjects');
  for (const id of [generatedId - 1, generatedId]) {
    assert.deepEqual(Object.keys(docs.get(`groupTransfers/submitted-${id}`)).sort(), allowedFields);
  }
  const removalSid = api.sid('1003');
  docs.set('groupTransfers/pending-removal', { ...savedAnomaly, sid: removalSid, action: 'remove',
    fromGroupKey: 'third-key', toGroupKey: '', status: 'pending' });
  assert.equal(await api.createFromAnomalyBatch([{ ...crossSubject[1], sid: removalSid }], ['third-key']), true,
    'A pending remove must not block a new major add');
  assert(api.findOpenRequestFor(removalSid, 'אנגלית', 'third-key', 'add'), 'Pending add is found with action filtering');
  const distinctSid = api.sid('1004');
  const distinctBefore = count();
  const distinct = await Promise.all([
    api.createFromAnomalyBatch([{ ...crossSubject[0], sid: distinctSid }], ['source-key']),
    api.createFromAnomalyBatch([{ ...crossSubject[1], sid: distinctSid }], ['third-key'])
  ]);
  assert.deepEqual(distinct, [true, true], 'Different concurrent batches wait rather than sharing a result');
  assert.equal(count(), distinctBefore + 2, 'Both different batches are actually submitted');
  cloud._firebase.auth.currentUser = null;
  assert.equal(api.findOpenRequestFor(anomaly.sid, 'מתמטיקה'), null, 'Signing out must hide the previous user cache');
  await assert.rejects(api.createFromAnomaly(anomaly), /אין חיבור/);
  assert.deepEqual({ ...api.normalizeDigest() }, { ...api.DEFAULT_DIGEST }, 'Default transferDigest must match Firestore contract');
  assert.deepEqual({ ...api.normalizeDigest({ autoEmailEnabled: false, remindersEnabled: false,
    reminderWorkdays: 99, maxReminders: 0, requireNewerMashovImport: false }) },
  { deliveryMode: 'sheet_realtime', autoEmailEnabled: false, remindersEnabled: false, reminderWorkdays: 10, maxReminders: 1, requireNewerMashovImport: false },
  'transferDigest must clamp workdays (1-10) and maxReminders (1-5)');
  assert.equal(api.normalizeDigest({ deliveryMode: 'daily_email' }).deliveryMode, 'daily_email',
    'transferDigest must preserve daily_email mode');
  assert.equal(api.normalizeDigest({ deliveryMode: 'invalid' }).deliveryMode, 'sheet_realtime',
    'transferDigest must default unknown deliveryMode to sheet_realtime');
  assert.deepEqual({ ...api.normalizeRequest({ id: 'r1', status: 'pending' }) },
    { id: 'r1', status: 'pending', reminderCount: 0, lastRemindedAt: null },
    'normalizeRequest must default reminderCount and lastRemindedAt');
  assert.equal(api.normalizeRequest({ reminderCount: 2, lastRemindedAt: '2026-12-10T08:00:00.000Z' }).reminderCount, 2,
    'normalizeRequest must preserve existing reminderCount');
  const withImport = api.buildPortal(roster, rows, 1234, Date.UTC(2026, 11, 10, 7, 30, 0));
  assert.equal(withImport.privateMap.lastMashovImportAt, '2026-12-10T07:30:00.000Z',
    'privateMap must store real Mashov import ISO timestamp');
  assert(!('lastMashovImportAt' in withImport.index), 'Public index must not expose lastMashovImportAt');
  assert.equal(api.buildPortal(roster, rows, 1234).privateMap.lastMashovImportAt, null,
    'privateMap must not invent page-load timestamp when no Mashov import exists');

  // Majority-based group composition labels
  const mkMembers = specs => specs.flatMap(([classKey, classLabel, gradeKey, count]) =>
    Array.from({ length: count }, () => ({ classKey, classLabel, gradeKey })));

  // (a) Majority class >= 70%: 24 in למור, 3 in י'6, 1 in זיקית -> למור first
  const majorityMembers = mkMembers([['י4', 'למור', 'י', 24], ['י6', "י'6", 'י', 3], ['י3', 'זיקית', 'י', 1]]);
  const majorityComp = api.summarizeGroupComposition(majorityMembers);
  assert.equal(majorityComp.summary, 'למור (24) +4', 'Majority >= 70% must lead with dominant class and short tail');
  assert.equal(majorityComp.fullBreakdown, "למור: 24, י'6: 3, זיקית: 1");
  const majorityLabel = api.formatGroupCompositionLabel(
    { groupId: '9', name: 'אזרחות י3-י6 רמי בר [9]', subject: 'אזרחות', teacher: 'רמי בר' },
    majorityMembers,
    { includeTeacher: true, includeGroupNum: true }
  );
  assert.equal(majorityLabel, 'אזרחות · למור (24) +4 · רמי בר · קבוצה 9',
    'Majority group label must replace raw A–B range with dominant class');

  // (b) Grade-level English tracking group: 4 classes from י' (26 total) + 1 from י"ב6
  const englishMembers = mkMembers([
    ['י1', 'קואלה', 'י', 8],
    ['י2', 'דביבון', 'י', 7],
    ['י4', 'למור', 'י', 6],
    ['י3', 'זיקית', 'י', 5],
    ['יב6', 'י"ב6', 'יב', 1]
  ]);
  const englishComp = api.summarizeGroupComposition(englishMembers);
  assert.equal(englishComp.dominantGradeKey, 'י', 'Dominant grade must ignore single outlier from another grade');
  assert.equal(englishComp.summary, "שכבת י' (26: קואלה, דביבון, למור…) +1",
    '4+ class tracking group must clearly show dominant grade, top 3 classes, and outlier tail');
  const englishLabel = api.formatGroupCompositionLabel(
    { groupId: '42', name: 'אנגלית 4 יח"ל י1-יב6 מורה ד [42]', subject: 'אנגלית 4 יח"ל', teacher: 'מורה ד' },
    englishMembers,
    { includeTeacher: true, includeGroupNum: true }
  );
  assert.equal(englishLabel, 'אנגלית 4 יח"ל · שכבת י\' (26: קואלה, דביבון, למור…) +1 · מורה ד · קבוצה 42');

  // Single class and 2-3 substantial classes
  assert.equal(api.summarizeGroupComposition(mkMembers([['י4', 'למור', 'י', 24]])).summary, 'למור (24)');
  assert.equal(api.summarizeGroupComposition(mkMembers([['י1', 'קואלה', 'י', 12], ['י2', 'דביבון', 'י', 11]])).summary,
    'קואלה (12), דביבון (11)');
  assert.equal(api.summarizeGroupComposition(mkMembers([['י1', 'קואלה', 'י', 12], ['י2', 'דביבון', 'י', 11], ['י3', 'זיקית', 'י', 2]])).summary,
    'קואלה (12), דביבון (11) +2');

  // CloudSync.cancelTransfer: pending (no sheet call), synced marked, synced skipped, synced failed / missing syncUrl
  cloud._firebase.auth.currentUser = { uid: 'staff', email: 'staff@example.test' };
  const fetchCalls = [];
  let nextFetchImpl = async () => ({ ok: true, json: async () => ({ ok: true, marked: true }) });
  context.fetch = async (url, opts) => {
    fetchCalls.push({ url, body: JSON.parse(opts.body) });
    return nextFetchImpl(url, opts);
  };
  docs.set('groupTransfers/c-pending', { id: 'c-pending', status: 'pending', sheetSyncStatus: 'pending', batchId: 'b-p', studentName: 'דנה', createdByUid: 'staff' });
  const rPending = await cloud.cancelTransfer('c-pending', { syncUrl: 'https://script.google.com/macros/s/test/exec' });
  assert.equal(docs.get('groupTransfers/c-pending').status, 'cancelled');
  assert.equal(rPending.sheetSync, 'not_needed');
  assert.equal(fetchCalls.length, 0, 'Pending request cancel must not call markTransferCancelledInSheet');

  docs.set('groupTransfers/c-synced-ok', { id: 'c-synced-ok', status: 'pending', sheetSyncStatus: 'synced', batchId: 'b-ok', studentName: 'נועם', createdByUid: 'staff' });
  const rMarked = await cloud.cancelTransfer('c-synced-ok', { syncUrl: 'https://script.google.com/macros/s/test/exec' });
  assert.equal(docs.get('groupTransfers/c-synced-ok').status, 'cancelled');
  assert.equal(rMarked.sheetSync, 'marked');
  assert.equal(fetchCalls.length, 1);
  assert.deepEqual(fetchCalls[0].body, { action: 'markTransferCancelledInSheet', requestId: 'c-synced-ok', batchId: 'b-ok', studentName: 'נועם' });

  nextFetchImpl = async () => ({ ok: true, json: async () => ({ ok: true, skipped: true }) });
  docs.set('groupTransfers/c-synced-skip', { id: 'c-synced-skip', status: 'pending', sheetSyncStatus: 'synced', batchId: 'b-sk', studentName: 'תמר', createdByUid: 'staff' });
  const rSkipped = await cloud.cancelTransfer('c-synced-skip', { syncUrl: 'https://script.google.com/macros/s/test/exec' });
  assert.equal(rSkipped.sheetSync, 'skipped');

  nextFetchImpl = async () => ({ ok: false, status: 500, json: async () => ({}) });
  docs.set('groupTransfers/c-synced-fail', { id: 'c-synced-fail', status: 'pending', sheetSyncStatus: 'synced', batchId: 'b-fl', studentName: 'יואב', createdByUid: 'staff' });
  const rFailed = await cloud.cancelTransfer('c-synced-fail', { syncUrl: 'https://script.google.com/macros/s/test/exec' });
  assert.equal(docs.get('groupTransfers/c-synced-fail').status, 'cancelled', 'Sheet failure must not revert Firestore cancel');
  assert.equal(rFailed.sheetSync, 'failed');

  cloud._extensionTelemetryUrl = '';
  docs.set('groupTransfers/c-synced-nourl', { id: 'c-synced-nourl', status: 'pending', sheetSyncStatus: 'synced', batchId: 'b-nu', studentName: 'אורי', createdByUid: 'staff' });
  const rNoUrl = await cloud.cancelTransfer('c-synced-nourl');
  assert.equal(docs.get('groupTransfers/c-synced-nourl').status, 'cancelled');
  assert.equal(rNoUrl.sheetSync, 'failed');
  assert.equal(rNoUrl.reason, 'missing_sync_url');
  delete context.fetch;

  console.log('PASS: transfer index/privacy, group numbers and persistence, add/remove/swap pairing, verification writes, routing');
})().catch(error => { console.error(error); process.exitCode = 1; });

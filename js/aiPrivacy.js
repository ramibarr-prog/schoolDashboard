(function () {
  'use strict';
  const sessionMap = new Map();
  let cachedVersion, cachedConfigRev, cachedSalt, cachedEngine;
  const maskIndexes = new WeakMap();
  const nameKey = value => Util.norm(value).toLocaleLowerCase();
  const headerKey = value => nameKey(value).replace(/[\s."״'׳_-]/g, '');
  const fullName = row => String(row.name || `${row.firstName || ''} ${row.lastName || ''}`).trim();
  const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function hash(value) {
    let h = 2166136261;
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619) >>> 0;
    }
    return h;
  }

  function createEngine(roster, salt, temporary = new Map(), source = null) {
    const tzToCode = new Map(source?.tzToCode), codeToName = new Map(source?.codeToName),
      byName = new Map(source?.byName), students = new Map(), sessions = new Map();
    roster.forEach(row => {
      const tz = Util.normId(row.tz);
      if (tz) students.set(tz, { ...row, tz, name: fullName(row) });
    });
    const ids = new Set(students.keys());
    function register(row, key) {
      let n = hash(`${salt}|${key}`) % 1000000000;
      let digits, code;
      do {
        digits = String(n).padStart(9, '0');
        code = `[[S${digits}]]`;
        n = (n + 1) % 1000000000;
      } while (digits === row.tz || ids.has(digits) || codeToName.has(code));
      const record = { ...row, code };
      codeToName.set(code, record);
      if (row.sessionKey) sessions.set(row.sessionKey, record);
      if (row.tz) tzToCode.set(row.tz, code);
      [row.name, `${row.lastName || ''} ${row.firstName || ''}`.trim()].filter(Boolean).forEach(name => {
        const key = nameKey(name);
        if (!byName.has(key)) byName.set(key, record);
        else if (byName.get(key)?.code !== code) byName.set(key, null);
      });
      return record;
    }
    if (source) {
      codeToName.forEach(row => { if (row.sessionKey) sessions.set(row.sessionKey, row); });
    } else {
      [...students.keys()].sort().forEach(tz => register(students.get(tz), tz));
      [...temporary.keys()].sort().forEach(key => {
        const row = temporary.get(key);
        if (!row.tz || !tzToCode.has(row.tz)) register(row, key);
      });
    }
    function resolve(tzValue, name, firstName = '', lastName = '') {
      const tz = Util.normId(tzValue);
      if (tz && tzToCode.has(tz)) return codeToName.get(tzToCode.get(tz));
      const found = byName.get(nameKey(name));
      if (found) {
        if (tz) tzToCode.set(tz, found.code);
        return found;
      }
      if (!tz && !Util.norm(name)) return null;
      const key = tz || `name:${nameKey(name)}`;
      const existing = temporary.get(key);
      if (existing) return sessions.get(key);
      if (!firstName && !lastName) {
        const parts = Util.norm(name).split(' ');
        firstName = parts.shift() || '';
        lastName = parts.join(' ');
      }
      const row = { tz, name: String(name).trim(), firstName, lastName, sessionKey: key };
      temporary.set(key, row);
      return register(row, key);
    }
    return { tzToCode, codeToName, byName, resolve,
      fork: () => createEngine(roster, salt, new Map(temporary), { tzToCode, codeToName, byName }) };
  }

  function engine() {
    const salt = CloudSync.passcode() || 'sd-local-salt';
    if (!cachedEngine || cachedVersion !== Store.version || cachedConfigRev !== Config.rev || cachedSalt !== salt) {
      cachedEngine = createEngine([...Store.trainees.values(), ...Config.getRosterAll()], salt, sessionMap);
      cachedVersion = Store.version;
      cachedConfigRev = Config.rev;
      cachedSalt = salt;
    }
    return cachedEngine;
  }

  function makeCleaner(map, aliases) {
    const replacements = new Map();
    function add(value, code) {
      const text = String(value ?? '').trim();
      if (text && !replacements.has(text)) replacements.set(text, code);
    }
    map.codeToName.forEach(row => {
      if (row.tz) { add(row.tz, row.code); add(row.tz.replace(/^0+(?=\d)/, ''), row.code); }
      add(row.name, row.code);
      add(Util.norm(row.name), row.code);
      if (row.firstName && row.lastName) add(`${row.lastName} ${row.firstName}`, row.code);
    });
    aliases.forEach(([text, code]) => add(text, code));
    const tokens = [...replacements.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b));
    if (!tokens.length) return value => value;
    const pattern = new RegExp(tokens.map(token => /^\d+$/.test(token) ?
      `(?<!\\d)${escapeRegex(token)}(?!\\d)` : escapeRegex(token)).join('|'), 'g');
    return value => typeof value === 'string' ? value.replace(pattern, token => replacements.get(token)) : value;
  }

  function newStats() { return { count: 0, students: new Set(), unknown: new Set(), valid: 0 }; }
  function translate(text, map = engine(), stats = newStats()) {
    const input = String(text);
    for (const code of input.match(/\[\[S\d+\]\]/g) || []) {
      if (!map.codeToName.get(code)?.name) stats.unknown.add(code);
    }
    const output = input.replace(/\[\[S\d{9}\]\]/g, code => {
      stats.valid++;
      const row = map.codeToName.get(code);
      if (!row?.name) return code;
      stats.count++;
      stats.students.add(code);
      return row.name;
    });
    return { output, stats };
  }

  function maskIndex(map) {
    const cached = maskIndexes.get(map);
    if (cached && cached.size === map.codeToName.size) return cached.root;
    const tokens = new Map();
    const add = (value, code) => {
      const key = nameKey(value).normalize('NFC');
      if (!key) return;
      if (!tokens.has(key)) tokens.set(key, new Set());
      tokens.get(key).add(code);
    };
    map.codeToName.forEach(row => {
      const parts = Util.norm(row.name).split(' ');
      const first = row.firstName || parts[0], last = row.lastName || parts.slice(1).join(' ');
      add(row.name, row.code);
      if (first && last) add(`${last} ${first}`, row.code);
      add(first, row.code);
      add(last, row.code);
      if (row.tz) {
        add(row.tz, row.code);
        add(row.tz.replace(/^0+(?=\d)/, ''), row.code);
      }
    });
    const root = { next: new Map() };
    tokens.forEach((codes, key) => {
      let node = root;
      for (const char of key) {
        if (!node.next.has(char)) node.next.set(char, { next: new Map() });
        node = node.next.get(char);
      }
      node.value = codes.size === 1 ? codes.values().next().value : '[שם מוסתר]';
    });
    maskIndexes.set(map, { size: map.codeToName.size, root });
    return root;
  }

  function maskFreeText(text, map = engine()) {
    const root = maskIndex(map), input = String(text).normalize('NFC'), word = /[\p{L}\p{N}]/u;
    let output = '', i = 0;
    while (i < input.length) {
      if (i && word.test(input[i - 1])) { output += input[i++]; continue; }
      let best = null;
      for (let prefix = 0; prefix <= 2; prefix++) {
        if (prefix && !'והלבכמש'.includes(input[i + prefix - 1] || '\0')) break;
        let node = root, pos = i + prefix;
        while (pos < input.length) {
          let char = input[pos].toLocaleLowerCase();
          if (/\s/.test(char)) char = ' ';
          node = node.next.get(char);
          if (!node) break;
          pos++;
          if (char === ' ') while (pos < input.length && /\s/.test(input[pos])) pos++;
          if (node.value && (pos === input.length || !word.test(input[pos])) &&
              (!best || pos > best.end || (pos === best.end && prefix < best.prefix)))
            best = { end: pos, prefix, value: node.value };
        }
      }
      if (best) { output += input.slice(i, i + best.prefix) + best.value; i = best.end; }
      else output += input[i++];
    }
    return output;
  }

  function translateDisplay(text, map = engine()) {
    const codes = [...map.codeToName.keys()].filter(code => map.codeToName.get(code)?.name)
      .sort((a, b) => b.length - a.length || a.localeCompare(b));
    if (!codes.length) return String(text);
    const bracketed = codes.filter(code => /^\[\[S\d+\]\]$/.test(code));
    const plain = codes.filter(code => !/^\[\[S\d+\]\]$/.test(code));
    const alternatives = [];
    if (bracketed.length) alternatives.push(`(?:${bracketed.map(escapeRegex).join('|')})`);
    if (plain.length) alternatives.push(`(?<![\\p{L}\\p{N}])(?:${plain.map(escapeRegex).join('|')})(?![\\p{L}\\p{N}])`);
    const pattern = new RegExp(alternatives.join('|'), 'gu');
    return String(text).replace(pattern, code => map.codeToName.get(code).name);
  }


  function clear() {
    sessionMap.clear();
    cachedVersion = cachedConfigRev = cachedSalt = cachedEngine = undefined;
  }
  window.addEventListener('sd:cloud-signedout', clear);
  window.addEventListener('sd:cloud-wipe', clear);
  window.AiPrivacy = { createEngine, engine, makeCleaner, maskFreeText, newStats, translate, translateDisplay, clear, sessionSize: () => sessionMap.size };
})();

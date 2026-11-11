/**
 * Finds migration statements that can break code still running against the old schema.
 * Pure SQL text analysis: no database, network or provider calls.
 */

const IDENTIFIER = String.raw`(?:"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$]*)`;
const OBJECT = `${IDENTIFIER}(?:\\s*\\.\\s*${IDENTIFIER})?`;

/** Blank comments, strings and dollar bodies without moving any SQL to another line. */
function maskSql(sql) {
  const out = sql.split('');
  const blank = (from, to) => {
    for (let i = from; i < to; i += 1) if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
  };
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i + 2);
      const stop = end === -1 ? sql.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === '/' && next === '*') {
      const start = i;
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith('/*', i)) { depth += 1; i += 2; }
        else if (sql.startsWith('*/', i)) { depth -= 1; i += 2; }
        else i += 1;
      }
      blank(start, i);
    } else if (c === "'") {
      const start = i;
      const backslashes = /[eE]/.test(sql[i - 1] ?? '') && !/[\w$]/.test(sql[i - 2] ?? '');
      i += 1;
      while (i < sql.length) {
        if (backslashes && sql[i] === '\\') { i += 2; continue; }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { i += 2; continue; }
          i += 1;
          break;
        }
        i += 1;
      }
      blank(start, i);
    } else if (c === '"') {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') { i += 2; continue; }
          i += 1;
          break;
        }
        if (sql[i] === ';') out[i] = ' ';
        i += 1;
      }
    } else if (c === '$' && !/[\w$]/.test(sql[i - 1] ?? '')) {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64))?.[0];
      if (!tag) { i += 1; continue; }
      const end = sql.indexOf(tag, i + tag.length);
      const stop = end === -1 ? sql.length : end + tag.length;
      blank(i, stop);
      i = stop;
    } else i += 1;
  }
  return out.join('');
}

function statementsOf(sql) {
  const masked = maskSql(sql);
  const lines = new Uint32Array(sql.length + 1);
  for (let i = 0; i < sql.length; i += 1) lines[i + 1] = lines[i] + (sql[i] === '\n' ? 1 : 0);
  const statements = [];
  let start = 0;
  for (let i = 0; i <= masked.length; i += 1) {
    if (i < masked.length && masked[i] !== ';') continue;
    const text = masked.slice(start, i);
    const offset = text.search(/\S/);
    if (offset !== -1) statements.push({ text: text.slice(offset).trim(), line: lines[start + offset] + 1 });
    start = i + 1;
  }
  return statements;
}

function splitTopLevel(text) {
  const parts = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '"') {
      i += 1;
      while (i < text.length) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') { i += 2; continue; }
          break;
        }
        i += 1;
      }
    } else if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth = Math.max(0, depth - 1);
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function identifierName(text) {
  const value = text.trim();
  return value.startsWith('"') ? value.slice(1, -1).replace(/""/g, '"') : value.toLowerCase();
}

function objectName(text) {
  const match = new RegExp(`^(${IDENTIFIER})(?:\\s*\\.\\s*(${IDENTIFIER}))?$`).exec(text.trim());
  if (!match) return null;
  return [identifierName(match[1]), match[2] ? identifierName(match[2]) : null].filter(Boolean).join('.');
}

function creationOf(statement) {
  const match = new RegExp(`^CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:(?:TEMP|TEMPORARY|UNLOGGED)\\s+)?(TABLE|VIEW|FUNCTION|SCHEMA|TYPE)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${OBJECT})`, 'i').exec(statement.text);
  if (!match) return null;
  return { kind: match[1].toLowerCase(), object: objectName(match[2]) };
}

function dropsOf(statement) {
  const prefix = /^DROP\s+(TABLE|FUNCTION|VIEW|SCHEMA|TYPE)\s+/i.exec(statement.text);
  if (!prefix) return [];
  const kind = prefix[1].toLowerCase();
  const rest = statement.text.slice(prefix[0].length)
    .replace(/^IF\s+EXISTS\s+/i, '')
    .replace(/\s+(?:CASCADE|RESTRICT)\s*$/i, '');
  return splitTopLevel(rest).map(part => {
    const name = new RegExp(`^(${OBJECT})`).exec(part.trim())?.[1];
    const object = name ? objectName(name) : null;
    return object ? { kind, object } : null;
  }).filter(Boolean);
}

function alterOf(statement) {
  const match = new RegExp(`^ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(${OBJECT})(?:\\s*\\*)?\\s+([\\s\\S]+)$`, 'i').exec(statement.text);
  if (!match) return null;
  return { table: objectName(match[1]), actions: splitTopLevel(match[2]) };
}

/** The destructive statements in one SQL file, with their one-based source lines. */
export function breakingStatements(sql) {
  const statements = statementsOf(sql);
  const created = new Set();
  const problems = [];
  const add = (statement, kind, object) => problems.push({ kind, object, line: statement.line });

  for (let index = 0; index < statements.length; index += 1) {
    const statement = statements[index];
    const creation = creationOf(statement);
    const nextCreation = index + 1 < statements.length ? creationOf(statements[index + 1]) : null;

    for (const drop of dropsOf(statement)) {
      const replaced = drop.kind === 'function' && nextCreation?.kind === 'function' && nextCreation.object === drop.object;
      if (replaced) add(statement, 'replace_function', drop.object);
      else if (!created.has(`${drop.kind}:${drop.object}`)) add(statement, `drop_${drop.kind}`, drop.object);
    }

    const alter = alterOf(statement);
    if (alter) {
      for (const rawAction of alter.actions) {
        const action = rawAction.trim();
        let match = new RegExp(`^RENAME\\s+TO\\s+${IDENTIFIER}\\s*$`, 'i').exec(action);
        if (match) { add(statement, 'rename_table', alter.table); continue; }
        match = new RegExp(`^RENAME\\s+(?:COLUMN\\s+)?(${IDENTIFIER})\\s+TO\\s+${IDENTIFIER}\\s*$`, 'i').exec(action);
        if (match) { add(statement, 'rename_column', `${alter.table}.${identifierName(match[1])}`); continue; }
        match = new RegExp(`^DROP\\s+(?:COLUMN\\s+)?(?:IF\\s+EXISTS\\s+)?(${IDENTIFIER})(?:\\s+(?:CASCADE|RESTRICT))?\\s*$`, 'i').exec(action);
        if (match) {
          const object = `${alter.table}.${identifierName(match[1])}`;
          if (!created.has(`table:${alter.table}`) && !created.has(`column:${object}`)) add(statement, 'drop_column', object);
          continue;
        }
        match = new RegExp(`^ALTER\\s+(?:COLUMN\\s+)?(${IDENTIFIER})\\s+(?:SET\\s+DATA\\s+)?TYPE\\b`, 'i').exec(action);
        if (match) { add(statement, 'alter_column_type', `${alter.table}.${identifierName(match[1])}`); continue; }
        match = new RegExp(`^ADD\\s+COLUMN\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(${IDENTIFIER})\\b`, 'i').exec(action);
        if (match) created.add(`column:${alter.table}.${identifierName(match[1])}`);
      }
    }

    if (creation?.object) created.add(`${creation.kind}:${creation.object}`);
  }
  return problems;
}

/** Check only migrations after the baseline; an exception applies to one exact file and object. */
export function checkCompatibility(chain, { since, accepted = [] } = {}) {
  const newFiles = chain.filter(entry => {
    const version = entry.version ?? /^(\d{14})/.exec(entry.file)?.[1];
    return version && version > since;
  });
  const problems = [];
  for (const entry of newFiles) {
    for (const problem of breakingStatements(entry.sql)) {
      const reviewed = accepted.some(item => item.file === entry.file && item.object === problem.object);
      if (!reviewed) problems.push({ file: entry.file, ...problem });
    }
  }
  return { checked: newFiles.length, problems };
}

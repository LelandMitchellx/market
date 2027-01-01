import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const [assetDir = 'market', output = resolve(assetDir, 'index.json')] = process.argv.slice(2);
const files = (await readdir(assetDir))
  .filter((file) => file.endsWith('.js'))
  .sort();
const items = [];
const ids = new Set();

const coreMetaKeys = new Set([
  'id',
  'name',
  'hosts',
  'baseHost',
  'routes',
  'exports',
  'scriptHash',
  'updatedAt',
  'cover',
  'cove',
]);

// Agent: 元数据阶段只做静态字面量解析，不执行任何社区脚本（node:vm 不构成安全边界）。
const identifierPart = /[A-Za-z0-9_$]/;

class LiteralReader {
  constructor(file, text, pos) {
    this.file = file;
    this.text = text;
    this.pos = pos;
  }

  fail(message) {
    throw new Error(`${this.file}: ${message} (偏移 ${this.pos})`);
  }

  peek() {
    return this.text[this.pos];
  }

  skipSpace() {
    for (;;) {
      const c = this.peek();
      if (c === undefined) return;
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\uFEFF') {
        this.pos += 1;
        continue;
      }
      if (c === '/' && this.text[this.pos + 1] === '/') {
        const end = this.text.indexOf('\n', this.pos);
        this.pos = end === -1 ? this.text.length : end + 1;
        continue;
      }
      if (c === '/' && this.text[this.pos + 1] === '*') {
        const end = this.text.indexOf('*/', this.pos + 2);
        if (end === -1) this.fail('块注释未闭合');
        this.pos = end + 2;
        continue;
      }
      return;
    }
  }

  readValue() {
    this.skipSpace();
    const c = this.peek();
    if (c === '{') return this.readObject();
    if (c === '[') return this.readArray();
    if (c === "'" || c === '"') return this.readString(c);
    if (c === '`') return this.readTemplate();
    if (c === '-' || (c >= '0' && c <= '9')) return this.readNumber();
    const word = this.readWord();
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null') return null;
    this.fail(`元数据必须是纯字面量，不支持表达式 ${word || String(c)}`);
  }

  readWord() {
    const start = this.pos;
    while (identifierPart.test(this.peek() ?? '')) this.pos += 1;
    return this.text.slice(start, this.pos);
  }

  readString(quote) {
    this.pos += 1;
    let out = '';
    for (;;) {
      const c = this.text[this.pos++];
      if (c === undefined) this.fail('字符串未闭合');
      if (c === quote) return out;
      if (c === '\n') this.fail('字符串中不允许裸换行');
      if (c !== '\\') {
        out += c;
        continue;
      }
      out += this.readEscape();
    }
  }

  readTemplate() {
    this.pos += 1;
    let out = '';
    for (;;) {
      const c = this.text[this.pos++];
      if (c === undefined) this.fail('模板字符串未闭合');
      if (c === '`') return out;
      if (c === '$' && this.peek() === '{') this.fail('元数据不支持模板插值');
      if (c === '\\') {
        out += this.readEscape();
        continue;
      }
      out += c;
    }
  }

  readEscape() {
    const c = this.text[this.pos++];
    if (c === undefined) this.fail('转义序列未完成');
    if (c === 'n') return '\n';
    if (c === 't') return '\t';
    if (c === 'r') return '\r';
    if (c === 'b') return '\b';
    if (c === 'f') return '\f';
    if (c === 'v') return '\v';
    if (c === '0') return '\0';
    if (c === '\n') return '';
    if (c === 'x') {
      const hex = this.text.slice(this.pos, this.pos + 2);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) this.fail('非法的 \\x 转义');
      this.pos += 2;
      return String.fromCharCode(parseInt(hex, 16));
    }
    if (c === 'u') {
      if (this.peek() === '{') {
        const end = this.text.indexOf('}', this.pos);
        const hex = this.text.slice(this.pos + 1, end);
        if (end === -1 || !/^[0-9a-fA-F]{1,6}$/.test(hex)) this.fail('非法的 \\u{} 转义');
        this.pos = end + 1;
        return String.fromCodePoint(parseInt(hex, 16));
      }
      const hex = this.text.slice(this.pos, this.pos + 4);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail('非法的 \\u 转义');
      this.pos += 4;
      return String.fromCharCode(parseInt(hex, 16));
    }
    return c;
  }

  readNumber() {
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(this.text.slice(this.pos));
    if (!match) this.fail('非法的数字字面量');
    this.pos += match[0].length;
    if (identifierPart.test(this.peek() ?? '') || this.peek() === '.') this.fail('非法的数字字面量');
    return Number(match[0]);
  }

  readKey() {
    this.skipSpace();
    const c = this.peek();
    if (c === "'" || c === '"') return this.readString(c);
    if (c === '-' || (c >= '0' && c <= '9')) return String(this.readNumber());
    const word = this.readWord();
    if (!word) this.fail('对象键必须是标识符或字符串');
    return word;
  }

  readObject() {
    this.pos += 1;
    const entries = [];
    for (;;) {
      this.skipSpace();
      if (this.peek() === '}') {
        this.pos += 1;
        return Object.fromEntries(entries);
      }
      const key = this.readKey();
      this.skipSpace();
      if (this.text[this.pos++] !== ':') this.fail('对象键后缺少冒号');
      entries.push([key, this.readValue()]);
      this.skipSpace();
      const separator = this.text[this.pos++];
      if (separator === ',') continue;
      if (separator === '}') return Object.fromEntries(entries);
      this.fail('对象成员之间缺少逗号');
    }
  }

  readArray() {
    this.pos += 1;
    const values = [];
    for (;;) {
      this.skipSpace();
      if (this.peek() === ']') {
        this.pos += 1;
        return values;
      }
      values.push(this.readValue());
      this.skipSpace();
      const separator = this.text[this.pos++];
      if (separator === ',') continue;
      if (separator === ']') return values;
      this.fail('数组元素之间缺少逗号');
    }
  }
}

// Agent: 词法扫描定位真正的 export default token，跳过注释/字符串/模板/正则，避免正文伪造元数据。
const regexPrefixKeywords = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void',
  'instanceof', 'yield', 'await', 'do', 'else', 'throw',
]);

const regexAllowedAfter = (prev) => {
  if (prev === '') return true;
  if (prev === 'str' || prev === 'regex' || prev === 'num') return false;
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(prev)) return regexPrefixKeywords.has(prev);
  return prev !== ')' && prev !== ']';
};

function skipComment(source, from) {
  if (source[from + 1] === '/') {
    const end = source.indexOf('\n', from);
    return end === -1 ? source.length : end + 1;
  }
  const end = source.indexOf('*/', from + 2);
  return end === -1 ? -1 : end + 2;
}

// Agent: 跳过空白与注释，遇到未闭合块注释返回 -1，无变化返回原位置。
function skipWhitespaceAndComments(source, from) {
  let p = from;
  for (;;) {
    const c = source[p];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\uFEFF') {
      p += 1;
      continue;
    }
    if (c === '/' && (source[p + 1] === '/' || source[p + 1] === '*')) {
      p = skipComment(source, p);
      if (p < 0) return -1;
      continue;
    }
    return p;
  }
}

function skipSpaceAndComments(source, from) {
  const next = skipWhitespaceAndComments(source, from);
  return next < 0 ? source.length : next;
}

function skipQuoted(source, from, quote) {
  let p = from + 1;
  while (p < source.length) {
    const c = source[p];
    if (c === '\\') {
      p += 2;
      continue;
    }
    if (c === quote) return p + 1;
    if (c === '\n') return -1;
    p += 1;
  }
  return -1;
}

function skipRegex(source, from) {
  let p = from + 1;
  let inClass = false;
  while (p < source.length) {
    const c = source[p];
    if (c === '\\') {
      p += 2;
      continue;
    }
    if (c === '\n') return -1;
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) {
      p += 1;
      while (identifierPart.test(source[p] ?? '')) p += 1;
      return p;
    }
    p += 1;
  }
  return -1;
}

function skipTemplate(source, from) {
  let p = from + 1;
  while (p < source.length) {
    const c = source[p];
    if (c === '\\') {
      p += 2;
      continue;
    }
    if (c === '`') return p + 1;
    if (c === '$' && source[p + 1] === '{') {
      p = skipBracedExpression(source, p + 2);
      if (p < 0) return -1;
      continue;
    }
    p += 1;
  }
  return -1;
}

function skipBracedExpression(source, from) {
  let p = from;
  let depth = 1;
  let prev = '';
  while (p < source.length) {
    const spaceEnd = skipWhitespaceAndComments(source, p);
    if (spaceEnd !== p) {
      if (spaceEnd < 0) return -1;
      p = spaceEnd;
      continue;
    }
    const c = source[p];
    if (c === "'" || c === '"') {
      p = skipQuoted(source, p, c);
      if (p < 0) return -1;
      prev = 'str';
      continue;
    }
    if (c === '`') {
      p = skipTemplate(source, p);
      if (p < 0) return -1;
      prev = 'str';
      continue;
    }
    if (c === '/' && regexAllowedAfter(prev)) {
      p = skipRegex(source, p);
      if (p < 0) return -1;
      prev = 'regex';
      continue;
    }
    if (identifierPart.test(c)) {
      const start = p;
      while (identifierPart.test(source[p] ?? '')) p += 1;
      prev = source.slice(start, p);
      continue;
    }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return p + 1;
    }
    prev = c;
    p += 1;
  }
  return -1;
}

function findMetaStart(file, source) {
  const fail = (message) => {
    throw new Error(`${file}: ${message}`);
  };
  const skip = (result, message) => {
    if (result < 0) fail(message);
    return result;
  };
  let p = 0;
  let prev = '';
  while (p < source.length) {
    const spaceEnd = skipWhitespaceAndComments(source, p);
    if (spaceEnd !== p) {
      p = skip(spaceEnd, '注释未闭合');
      continue;
    }
    const c = source[p];
    if (c === "'" || c === '"') {
      p = skip(skipQuoted(source, p, c), '字符串未闭合');
      prev = 'str';
      continue;
    }
    if (c === '`') {
      p = skip(skipTemplate(source, p), '模板字符串未闭合');
      prev = 'str';
      continue;
    }
    if (c === '/' && regexAllowedAfter(prev)) {
      p = skip(skipRegex(source, p), '正则字面量未闭合');
      prev = 'regex';
      continue;
    }
    if (identifierPart.test(c)) {
      const start = p;
      while (identifierPart.test(source[p] ?? '')) p += 1;
      const ident = source.slice(start, p);
      if (ident === 'export') {
        const next = skipSpaceAndComments(source, p);
        if (source.startsWith('default', next) && !identifierPart.test(source[next + 7] ?? '')) {
          return next + 7;
        }
      }
      prev = ident;
      continue;
    }
    if (c >= '0' && c <= '9') {
      while (identifierPart.test(source[p] ?? '') || source[p] === '.') p += 1;
      prev = 'num';
      continue;
    }
    prev = c;
    p += 1;
  }
  fail('缺少有效的默认导出配置 (export default) 或 id/name');
}

function parseMeta(file, source) {
  const reader = new LiteralReader(file, source, findMetaStart(file, source));
  const meta = reader.readValue();
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    throw new Error(`${file}: export default 必须是纯对象字面量`);
  }
  return meta;
}

// Agent: 发布清单使用静态元数据与成品内容哈希，输出规范 MarketItem 格式。
for (const file of files) {
  const content = await readFile(resolve(assetDir, file));
  const meta = parseMeta(file, content.toString('utf8'));
  if (typeof meta.id !== 'string' || !meta.id.trim() ||
      typeof meta.name !== 'string' || !meta.name.trim()) {
    throw new Error(`${file} 缺少有效的默认导出配置 (export default) 或 id/name`);
  }
  const id = meta.id.trim();
  if (ids.has(id)) throw new Error(`扩展标识重复: ${id}`);
  ids.add(id);

  const customMeta = {};
  for (const [key, value] of Object.entries(meta)) {
    if (!coreMetaKeys.has(key) && value !== undefined) {
      customMeta[key] = value;
    }
  }

  items.push({
    id,
    name: meta.name.trim(),
    scriptUrl: file,
    scriptHash: createHash('sha256').update(content).digest('hex'),
    ...(Object.keys(customMeta).length > 0 ? { meta: customMeta } : {}),
  });
}
await writeFile(output, `${JSON.stringify({ items }, null, 2)}\n`);
console.log(`已生成 ${items.length} 个扩展条目`);

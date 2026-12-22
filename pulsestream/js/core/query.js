/**
 * Query language: lexer -> recursive-descent parser -> AST -> compiled predicate.
 *
 *   or      := and ( OR and )*
 *   and     := unary ( AND? unary )*          adjacent terms are ANDed
 *   unary   := ( NOT | '-' | '!' ) unary | primary
 *   primary := '(' or ')' | FIELD OP value | FIELD ':' '(' or ')' | text | /regex/flags
 */
(function (root) {
  'use strict';
  root.PulseStream.core.query = function (use) {
    const { LEVELS } = use('ringBuffer');

    const FIELD_ALIASES = {
      level: 'level', severity: 'level', lvl: 'level',
      service: 'service', svc: 'service',
      status: 'status', code: 'status',
      latency: 'latency', duration: 'latency', ms: 'latency',
      message: 'message', msg: 'message',
      trace: 'trace', traceid: 'trace', trace_id: 'trace',
      span: 'span', spanid: 'span', span_id: 'span',
      parent: 'parent', parentid: 'parent',
      ts: 'ts', time: 'ts', timestamp: 'ts',
    };
    const LEVEL_ALIASES = { TRACE: 0, WARNING: 2, ERR: 3, CRITICAL: 4, CRIT: 4, PANIC: 4 };
    // `:` must touch the field name; symbolic operators may have spaces around them.
    const FIELD_PATTERN = /([A-Za-z_@][\w.@-]*)(:>=|:<=|:>|:<|:|\s*(?:>=|<=|!=|==|=|>|<))/y;
    const RELATIONAL = new Set(['>', '>=', '<', '<=']);

    class QueryError extends Error {
      constructor(message, pos = 0, end = pos + 1) {
        super(message);
        this.name = 'QueryError';
        this.pos = pos;
        this.end = end;
      }
    }

    // ---------------------------------------------------------------- lexer

    const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
    const isBoundary = (c) => c === undefined || isSpace(c) || c === ')';

    /**
     * Reads /pattern/flags at `start`. Returns null when it is not a complete regex, which lets
     * values such as path:/v1/orders stay plain text.
     */
    function readRegex(input, start) {
      let inClass = false;
      for (let i = start + 1; i < input.length; i++) {
        const c = input[i];
        if (c === '\\') i++;
        else if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass && i > start + 1) {
          let end = i + 1;
          while (end < input.length && /[a-z]/i.test(input[end])) end++;
          const flags = input.slice(i + 1, end);
          if (/^[dgimsuvy]*$/.test(flags) && isBoundary(input[end])) {
            return { source: input.slice(start + 1, i), flags, end };
          }
        }
      }
      return null;
    }

    function readQuoted(input, start) {
      const quote = input[start];
      let value = '';
      for (let i = start + 1; i < input.length; i++) {
        if (input[i] === '\\' && i + 1 < input.length) value += input[++i];
        else if (input[i] === quote) return { value, end: i + 1 };
        else value += input[i];
      }
      throw new QueryError('Unclosed quote', start, input.length);
    }

    function lex(input) {
      const tokens = [];
      let i = 0;

      const readValue = (afterField) => {
        const start = i;
        const c = input[i];
        if (c === '"' || c === "'") {
          const { value, end } = readQuoted(input, i);
          i = end;
          tokens.push({ type: 'STRING', value, pos: start, end });
          return;
        }
        if (c === '/') {
          const regex = readRegex(input, i);
          if (regex) {
            i = regex.end;
            tokens.push({ type: 'REGEX', source: regex.source, flags: regex.flags, pos: start, end: i });
            return;
          }
          if (!afterField) throw new QueryError('Unclosed regex: expected a closing /', start, input.length);
        }
        while (i < input.length && !isSpace(input[i]) && input[i] !== ')' && input[i] !== '(' && input[i] !== '"') i++;
        const value = input.slice(start, i);
        const type = afterField ? 'WORD'
          : value === 'AND' || value === '&&' ? 'AND'
          : value === 'OR' || value === '||' ? 'OR'
          : value === 'NOT' ? 'NOT'
          : 'WORD';
        tokens.push({ type, value, pos: start, end: i });
      };

      while (i < input.length) {
        const c = input[i];
        if (isSpace(c)) { i++; continue; }
        if (c === '(' || c === ')') {
          tokens.push({ type: c, pos: i, end: ++i });
          continue;
        }
        if ((c === '-' || c === '!') && i + 1 < input.length && !isBoundary(input[i + 1])) {
          tokens.push({ type: 'NOT', pos: i, end: ++i });
          continue;
        }
        FIELD_PATTERN.lastIndex = i;
        const field = FIELD_PATTERN.exec(input);
        if (field) {
          const symbol = field[2].trim();
          const op = symbol.length > 1 && symbol[0] === ':' ? symbol.slice(1) : symbol === '==' ? '=' : symbol;
          const pos = i;
          i += field[0].length;
          tokens.push({ type: 'FIELD', name: field[1], op, pos, end: i });
          while (i < input.length && isSpace(input[i]) && op !== ':') i++;
          if (i >= input.length || isSpace(input[i]) || input[i] === ')') {
            throw new QueryError(`Expected a value after "${field[0]}"`, pos, i);
          }
          if (input[i] !== '(') readValue(true);
          continue;
        }
        readValue(false);
      }
      return tokens;
    }

    // ---------------------------------------------------------------- parser

    function parse(input) {
      const tokens = lex(input);
      let p = 0;
      const peek = () => tokens[p];
      const isTermEnd = (t) => !t || t.type === ')' || t.type === 'OR' || t.type === 'AND';

      function parseOr(ctx) {
        const nodes = [parseAnd(ctx)];
        while (peek() && peek().type === 'OR') {
          const op = tokens[p++];
          if (isTermEnd(peek())) throw new QueryError('Expected a term after OR', op.pos, op.end);
          nodes.push(parseAnd(ctx));
        }
        return nodes.length === 1 ? nodes[0] : { type: 'or', nodes };
      }

      function parseAnd(ctx) {
        const nodes = [parseUnary(ctx)];
        while (peek() && peek().type !== 'OR' && peek().type !== ')') {
          if (peek().type === 'AND') {
            const op = tokens[p++];
            if (isTermEnd(peek())) throw new QueryError('Expected a term after AND', op.pos, op.end);
          }
          nodes.push(parseUnary(ctx));
        }
        return nodes.length === 1 ? nodes[0] : { type: 'and', nodes };
      }

      function parseUnary(ctx) {
        let negate = false;
        while (peek() && peek().type === 'NOT') {
          const op = tokens[p++];
          if (isTermEnd(peek())) throw new QueryError('Expected a term after NOT', op.pos, op.end);
          negate = !negate;
        }
        const node = parsePrimary(ctx);
        return negate ? { type: 'not', node } : node;
      }

      function parseGroup(open, ctx) {
        if (!peek() || peek().type === ')') throw new QueryError('Empty group', open.pos, open.end + 1);
        const node = parseOr(ctx);
        if (!peek() || peek().type !== ')') throw new QueryError('Missing closing )', open.pos, open.end);
        p++;
        return node;
      }

      function parsePrimary(ctx) {
        const token = tokens[p++];
        if (!token) throw new QueryError('Expected a search term', input.length);
        switch (token.type) {
          case '(':
            return parseGroup(token, ctx);
          case 'FIELD': {
            if (ctx) throw new QueryError('Fields cannot be nested inside a value group', token.pos, token.end);
            const value = tokens[p++];
            if (value.type === '(') return parseGroup(value, token);
            return comparison(token, value);
          }
          case 'WORD':
          case 'STRING':
          case 'REGEX':
            if (ctx) return comparison(ctx, token);
            if (token.type === 'REGEX') return { type: 'regex', regex: safeRegex(token.source, token.flags, token.pos, token.end) };
            return { type: 'text', value: token.value };
          default:
            throw new QueryError(`Unexpected ${token.type}`, token.pos, token.end);
        }
      }

      if (!tokens.length) return null;
      const ast = parseOr(null);
      if (p < tokens.length) throw new QueryError('Unexpected )', tokens[p].pos, tokens[p].end);
      return ast;
    }

    /** Validates one comparison at parse time, so the UI can report the mistake while typing. */
    function comparison(fieldToken, value) {
      const field = FIELD_ALIASES[fieldToken.name.toLowerCase()] || 'attr';
      const { op } = fieldToken;
      const relational = RELATIONAL.has(op);
      const fail = (message) => { throw new QueryError(message, value.pos, value.end); };
      const node = { type: 'compare', field, name: fieldToken.name, op, pos: fieldToken.pos, end: fieldToken.end };

      if (value.type === 'REGEX') {
        if (relational) fail(`"${op}" cannot be used with a regex`);
        if (field === 'status' || field === 'latency' || field === 'ts') fail(`${fieldToken.name} is numeric; regex is not supported`);
        node.regex = safeRegex(value.source, value.flags, value.pos, value.end);
        return node;
      }
      const raw = value.value;
      if (field === 'level') {
        const name = raw.toUpperCase();
        const index = LEVELS.indexOf(name) >= 0 ? LEVELS.indexOf(name) : LEVEL_ALIASES[name];
        if (index === undefined) fail(`Unknown level "${raw}". Use ${LEVELS.join(', ')}`);
        node.number = index;
      } else if (field === 'status') {
        const cls = /^([1-5])xx$/i.exec(raw);
        if (cls && !relational) node.statusClass = Number(cls[1]);
        else {
          node.number = Number(raw);
          if (raw === '' || !Number.isFinite(node.number)) fail(`"${raw}" is not a status code`);
        }
      } else if (field === 'latency') {
        node.number = parseDuration(raw);
        if (Number.isNaN(node.number)) fail(`"${raw}" is not a duration. Try 250, 250ms or 1.5s`);
      } else if (field === 'ts') {
        node.number = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : Date.parse(raw);
        if (Number.isNaN(node.number)) fail(`"${raw}" is not a timestamp. Try 2026-01-31T09:00:00Z`);
      } else if (relational) {
        node.number = Number(raw);
        if (field !== 'attr') fail(`${fieldToken.name} is text; use : or =`);
        if (raw === '' || Number.isNaN(node.number)) fail(`"${op}" needs a number`);
      } else {
        node.value = raw;
        node.wildcard = value.type === 'WORD' && raw.includes('*');
      }
      return node;
    }

    /** "250" | "250ms" | "1.5s" | "80us" | "2m" -> milliseconds, NaN if unparseable. */
    function parseDuration(raw) {
      const match = /^\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*(ns|us|µs|ms|s|m)?\s*$/i.exec(raw);
      if (!match) return NaN;
      const scale = { ns: 1e-6, us: 1e-3, 'µs': 1e-3, ms: 1, s: 1000, m: 60000 };
      return Number(match[1]) * scale[(match[2] || 'ms').toLowerCase()];
    }

    // ---------------------------------------------------------------- regex safety

    /**
     * Heuristic guard against exponential backtracking: rejects an unbounded quantifier applied to
     * a group that already contains one, e.g. (a+)+. It does not catch overlapping alternations.
     */
    function hasNestedQuantifier(source) {
      const isUnbounded = (i) => source[i] === '*' || source[i] === '+' || /^\{\d+,\}/.test(source.slice(i, i + 12));
      const stack = [false];
      for (let i = 0; i < source.length; i++) {
        const c = source[i];
        if (c === '\\') i++;
        else if (c === '[') {
          while (++i < source.length && source[i] !== ']') if (source[i] === '\\') i++;
        } else if (c === '(') stack.push(false);
        else if (c === ')' && stack.length > 1) {
          const inner = stack.pop();
          if (inner && isUnbounded(i + 1)) return true;
          if (inner) stack[stack.length - 1] = true;
        } else if (isUnbounded(i)) stack[stack.length - 1] = true;
      }
      return false;
    }

    function safeRegex(source, flags, pos = 0, end = pos + 1) {
      if (hasNestedQuantifier(source)) {
        throw new QueryError('Nested quantifiers such as (a+)+ can hang the engine. Simplify the pattern', pos, end);
      }
      try {
        return new RegExp(source, flags.replace(/[gy]/g, '')); // g and y make test() stateful
      } catch (error) {
        throw new QueryError(error.message.replace(/^Invalid regular expression:\s*/, 'Invalid regex: '), pos, end);
      }
    }

    /** Entry point. In regex mode the whole input is one pattern, case-insensitive by default. */
    function parseQuery(input, { regexMode = false } = {}) {
      if (!input.trim()) return null;
      if (!regexMode) return parse(input);
      const text = input.trim();
      const literal = text[0] === '/' ? readRegex(text, 0) : null;
      const regex = literal && literal.end === text.length
        ? safeRegex(literal.source, literal.flags, 0, text.length)
        : safeRegex(text, 'i', 0, text.length);
      return { type: 'regex', regex };
    }

    /** Names of non-built-in fields used by a query, so the UI can warn about typos. */
    function attributeFields(ast, out = []) {
      if (!ast) return out;
      if (ast.type === 'compare' && ast.field === 'attr') out.push(ast.name);
      if (ast.node) attributeFields(ast.node, out);
      if (ast.nodes) ast.nodes.forEach((node) => attributeFields(node, out));
      return out;
    }

    // ---------------------------------------------------------------- compiler

    const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const containsRegex = (s) => new RegExp(escapeRegex(s), 'i');

    function stringTest(node) {
      if (node.regex) return (s) => node.regex.test(s);
      if (node.wildcard) {
        const regex = new RegExp('^' + node.value.split('*').map(escapeRegex).join('.*') + '$', 'is');
        return (s) => regex.test(s);
      }
      const wanted = node.value.toLowerCase();
      return (s) => s.length === wanted.length && s.toLowerCase() === wanted;
    }

    function numberTest(op, n) {
      switch (op) {
        case '>': return (x) => x > n;
        case '>=': return (x) => x >= n;
        case '<': return (x) => x < n;
        case '<=': return (x) => x <= n;
        case '!=': return (x) => x !== n;
        default: return (x) => x === n;
      }
    }

    /** Evaluates a string predicate once per distinct dictionary value, including later additions. */
    function dictionaryTest(dictionary, test) {
      const memo = [];
      return (id) => {
        const known = memo[id];
        return known !== undefined ? known : (memo[id] = test(dictionary.values[id]));
      };
    }

    function readAttribute(attrs, name) {
      if (!attrs) return undefined;
      if (Object.prototype.hasOwnProperty.call(attrs, name)) return attrs[name];
      if (!name.includes('.')) return undefined;
      let value = attrs;
      for (const key of name.split('.')) {
        if (value === null || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, key)) return undefined;
        value = value[key];
      }
      return value;
    }

    const asText = (value) => (value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value));

    /** Compiles to { test(slot), cost }. Cost orders AND/OR operands so cheap checks run first. */
    function compileNode(node, ring) {
      switch (node.type) {
        case 'and':
        case 'or':
          return combine(node.type, node.nodes.map((child) => compileNode(child, ring)));
        case 'not': {
          const { test, cost } = compileNode(node.node, ring);
          return { test: (i) => !test(i), cost };
        }
        case 'text': {
          const { message, service, trace } = ring;
          const regex = containsRegex(node.value);
          const inService = dictionaryTest(ring.services, (s) => regex.test(s));
          if (/^[0-9a-f-]{6,}$/i.test(node.value)) {
            return { test: (i) => inService(service[i]) || regex.test(message[i]) || regex.test(trace[i]), cost: 60 };
          }
          return { test: (i) => inService(service[i]) || regex.test(message[i]), cost: 40 };
        }
        case 'regex': {
          const { message, service } = ring;
          const inService = dictionaryTest(ring.services, (s) => node.regex.test(s));
          return { test: (i) => inService(service[i]) || node.regex.test(message[i]), cost: 50 };
        }
        default:
          return compileComparison(node, ring);
      }
    }

    function compileComparison(node, ring) {
      const { op } = node;
      const negated = op === '!=';
      switch (node.field) {
        case 'level': {
          const { level } = ring;
          const test = node.regex ? (x) => node.regex.test(LEVELS[x]) !== negated : numberTest(op, node.number);
          const allowed = LEVELS.map((_, x) => test(x));
          return { test: (i) => allowed[level[i]], cost: 1 };
        }
        case 'service': {
          const { service } = ring;
          const matches = stringTest(node);
          const test = dictionaryTest(ring.services, (s) => matches(s) !== negated);
          return { test: (i) => test(service[i]), cost: 2 };
        }
        case 'status': {
          const { status } = ring;
          if (node.statusClass) {
            const lo = node.statusClass * 100;
            return { test: (i) => (status[i] >= lo && status[i] < lo + 100) !== negated, cost: 1 };
          }
          const test = numberTest(op, node.number);
          return { test: negated ? (i) => test(status[i]) : (i) => status[i] !== 0 && test(status[i]), cost: 1 };
        }
        case 'latency': {
          const { latency } = ring; // comparisons with NaN are false, so unrecorded values never match
          const exact = op === ':' || op === '=' || negated;
          const test = numberTest(op, exact ? Math.fround(node.number) : node.number);
          return { test: (i) => test(latency[i]), cost: 1 };
        }
        case 'ts': {
          const { ts } = ring;
          const test = numberTest(op, node.number);
          return { test: (i) => test(ts[i]), cost: 1 };
        }
        case 'message': {
          const { message } = ring;
          if (op === ':' && !node.regex && !node.wildcard) {
            const regex = containsRegex(node.value);
            return { test: (i) => regex.test(message[i]), cost: 38 };
          }
          const matches = stringTest(node);
          return { test: (i) => matches(message[i]) !== negated, cost: 42 };
        }
        case 'trace':
        case 'span':
        case 'parent': {
          const column = ring[node.field];
          const matches = stringTest(node);
          return { test: (i) => matches(column[i]) !== negated, cost: 10 };
        }
        default: {
          const { attrs } = ring;
          const { name } = node;
          if (RELATIONAL.has(op)) {
            const test = numberTest(op, node.number);
            return {
              test: (i) => {
                const value = readAttribute(attrs[i], name);
                return value !== undefined && value !== null && value !== '' && test(Number(value));
              },
              cost: 20,
            };
          }
          const matches = stringTest(node);
          return {
            test: (i) => {
              const value = readAttribute(attrs[i], name);
              return (value !== undefined && matches(asText(value))) !== negated;
            },
            cost: 30,
          };
        }
      }
    }

    function combine(type, parts) {
      parts.sort((a, b) => a.cost - b.cost);
      const cost = parts.reduce((sum, part) => sum + part.cost, 0);
      const tests = parts.map((part) => part.test);
      if (tests.length === 2) {
        const [a, b] = tests;
        return { test: type === 'and' ? (i) => a(i) && b(i) : (i) => a(i) || b(i), cost };
      }
      const stopOn = type === 'or';
      return {
        test: (i) => {
          for (let k = 0; k < tests.length; k++) if (tests[k](i) === stopOn) return stopOn;
          return !stopOn;
        },
        cost,
      };
    }

    /** @returns {((slot: number) => boolean) | null} null means "match everything" */
    function compile(ast, ring) {
      return ast ? compileNode(ast, ring).test : null;
    }

    return { parseQuery, compile, attributeFields, parseDuration, hasNestedQuantifier, QueryError, FIELD_ALIASES };
  };
})(globalThis);

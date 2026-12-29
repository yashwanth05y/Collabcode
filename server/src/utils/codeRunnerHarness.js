/**
 * codeRunnerHarness.js
 *
 * Detects standalone / LeetCode-style function definitions (like `def reverseList(head):`)
 * that have no top-level driver or output statement, and appends a lightweight test harness
 * with ListNode/TreeNode helpers and sample or example inputs so they execute cleanly.
 *
 * Code that already contains top-level execution / print / main() is returned untouched.
 */

function hasPythonDriver(code) {
  const lines = code.split(/\r?\n/);
  let inBlockComment = false;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (/^(['"]{3})/.test(trimmed)) {
      const quote = trimmed.slice(0, 3);
      const rest = trimmed.slice(3);
      if (!rest.includes(quote)) {
        inBlockComment = !inBlockComment;
      }
      continue;
    }
    if (inBlockComment) continue;
    if (trimmed.startsWith('#')) continue;

    // Only inspect top-level (non-indented) lines
    if (/^\s/.test(raw)) continue;

    if (/^(import|from|def|async\s+def|class|@)\b/.test(trimmed)) continue;
    // Simple top-level constant assignment like `INF = 10**9` is fine, but a call like `res = solve(...)` counts as driver
    if (/^[A-Za-z_]\w*\s*=\s*[^=]/.test(trimmed) && !/\w+\s*\(/.test(trimmed.split('=').slice(1).join('='))) {
      continue;
    }
    // Any other top-level statement (print, function call, if __name__, loop, etc.) means user wrote a driver
    return true;
  }

  return /\b(def|class)\b/.test(code) ? false : true;
}

function hasJavaScriptDriver(code) {
  // Check if there's any output or top-level invocation outside function/class declarations
  if (/\bconsole\.(log|info|warn|error|dir|table)\s*\(/.test(code)) return true;
  if (/\bprocess\.stdout\.write\s*\(/.test(code)) return true;

  // Strip block and line comments
  const cleaned = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .trim();

  if (!cleaned) return true;
  // If user didn't declare any function or class, don't wrap
  if (!/\b(function|class)\b|=>/.test(cleaned)) return true;

  // Track brace depth; any top-level call outside declarations means user wrote a driver
  let depth = 0;
  for (const line of cleaned.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) {
      for (const ch of line) {
        if (ch === '{') depth++;
        else if (ch === '}') depth = Math.max(0, depth - 1);
      }
      continue;
    }
    if (depth === 0) {
      const isDecl = /^(function\s+|async\s+function\s+|class\s+|const\s+\w+\s*=\s*(async\s*)?(\([^)]*\)|[A-Za-z_]\w*)\s*=>|let\s+\w+\s*=\s*(async\s*)?(\([^)]*\)|[A-Za-z_]\w*)\s*=>|var\s+\w+\s*=\s*function|const\s+\w+\s*=\s*function|import\s+|export\s+)/.test(t);
      if (!isDecl && /\w+\s*\(/.test(t)) return true;
    }
    for (const ch of line) {
      if (ch === '{') depth++;
      else if (ch === '}') depth = Math.max(0, depth - 1);
    }
  }
  return false;
}

function buildPythonHarness(code, stdin, problem) {
  const rawInput = (stdin && stdin.trim()) ? stdin.trim() : (problem?.exampleInput || '');
  const expected = problem?.exampleOutput ? String(problem.exampleOutput) : '';
  const inputJson = JSON.stringify(rawInput);
  const expectedJson = JSON.stringify(expected);

  // Only inject ListNode / TreeNode if user didn't define them
  const defineListNode = /\bclass\s+ListNode\b/.test(code) ? '' : `
class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next
`;
  const defineTreeNode = /\bclass\s+TreeNode\b/.test(code) ? '' : `
class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right
`;

  const harness = `
# --- CollabCode Auto-Run Harness ---
import ast as _cc_ast, inspect as _cc_inspect, json as _cc_json, re as _cc_re
${defineListNode}
${defineTreeNode}
def _cc_to_list(arr):
    if not isinstance(arr, list):
        return arr
    dummy = ListNode(0)
    cur = dummy
    for v in arr:
        cur.next = ListNode(v)
        cur = cur.next
    return dummy.next

def _cc_from_list(node):
    out = []
    seen = set()
    while node is not None and id(node) not in seen:
        seen.add(id(node))
        out.append(getattr(node, 'val', node))
        node = getattr(node, 'next', None)
    return out

def _cc_to_tree(arr):
    if not isinstance(arr, list) or not arr:
        return None
    from collections import deque
    root = TreeNode(arr[0])
    q = deque([root])
    i = 1
    while q and i < len(arr):
        node = q.popleft()
        if i < len(arr) and arr[i] is not None:
            node.left = TreeNode(arr[i])
            q.append(node.left)
        i += 1
        if i < len(arr) and arr[i] is not None:
            node.right = TreeNode(arr[i])
            q.append(node.right)
        i += 1
    return root

def _cc_from_tree(root):
    if root is None:
        return []
    from collections import deque
    out, q = [], deque([root])
    while q:
        n = q.popleft()
        if n is None:
            out.append(None)
        else:
            out.append(n.val)
            q.append(n.left)
            q.append(n.right)
    while out and out[-1] is None:
        out.pop()
    return out

def _cc_parse_literal(txt):
    t = txt.strip()
    if t == 'true': return True
    if t == 'false': return False
    if t == 'null': return None
    try:
        return _cc_ast.literal_eval(t)
    except Exception:
        return t

def _cc_parse_inputs(raw):
    if not raw or not raw.strip():
        return {}, []
    named = {}
    positional = []
    # Split on top-level commas or newlines
    parts, buf, depth, quote = [], [], 0, None
    for ch in raw:
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = None
        elif ch in ('"', "'"):
            quote = ch
            buf.append(ch)
        elif ch in '([{':
            depth += 1
            buf.append(ch)
        elif ch in ')]}':
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch in (',', '\\n') and depth == 0:
            s = ''.join(buf).strip()
            if s: parts.append(s)
            buf = []
        else:
            buf.append(ch)
    tail = ''.join(buf).strip()
    if tail: parts.append(tail)

    for p in parts:
        m = _cc_re.match(r'^([A-Za-z_]\\w*)\\s*=\\s*(.+)$', p)
        if m:
            named[m.group(1)] = _cc_parse_literal(m.group(2))
        else:
            positional.append(_cc_parse_literal(p))
    return named, positional

def _cc_default_arg(name):
    n = name.lower()
    if any(k in n for k in ('head', 'list', 'l1', 'l2', 'node')):
        return [1, 2, 3, 4, 5]
    if 'root' in n or 'tree' in n:
        return [1, 2, 3, 4, 5]
    if any(k in n for k in ('nums', 'arr', 'prices', 'height', 'digits', 'candidates')):
        return [2, 7, 11, 15]
    if any(k in n for k in ('matrix', 'grid', 'board', 'intervals')):
        return [[1, 3], [2, 6], [8, 10]]
    if any(k in n for k in ('target', 'k', 'val', 'amount', 'key')):
        return 9
    if n in ('s', 'str', 'word', 'text', 'pattern', 't'):
        return 'abcabcbb'
    if n in ('n', 'm', 'count', 'size'):
        return 5
    return [1, 2, 3]

def _cc_coerce(param_name, val, raw_is_list=True):
    n = param_name.lower()
    if isinstance(val, list):
        if any(k in n for k in ('head', 'list', 'l1', 'l2')) or (n == 'node' and raw_is_list):
            return _cc_to_list(val)
        if 'root' in n or 'tree' in n:
            return _cc_to_tree(val)
    return val

def _cc_format_out(res):
    if isinstance(res, ListNode):
        return _cc_from_list(res)
    if isinstance(res, TreeNode):
        return _cc_from_tree(res)
    return res

def _cc_run():
    fn_name = None
    fn = None
    g = globals()
    if 'Solution' in g and isinstance(g['Solution'], type):
        sol = g['Solution']()
        methods = [k for k, v in vars(g['Solution']).items() if not k.startswith('_') and callable(v)]
        if methods:
            fn_name = 'Solution().' + methods[-1]
            fn = getattr(sol, methods[-1])
    if fn is None:
        skip = {'ListNode', 'TreeNode'}
        user_fns = [
            (k, v) for k, v in list(g.items())
            if not k.startswith('_') and k not in skip and callable(v)
            and getattr(v, '__module__', None) == __name__
        ]
        if user_fns:
            fn_name, fn = user_fns[-1]

    if fn is None:
        return

    sig = _cc_inspect.signature(fn)
    params = [p for p in sig.parameters.values() if p.name != 'self']
    named, pos = _cc_parse_inputs(${inputJson})

    args = []
    display_args = []
    pos_idx = 0
    for p in params:
        if p.name in named:
            raw_val = named[p.name]
        elif pos_idx < len(pos):
            raw_val = pos[pos_idx]
            pos_idx += 1
        elif p.default is not _cc_inspect.Parameter.empty:
            raw_val = p.default
        else:
            raw_val = _cc_default_arg(p.name)
        display_args.append(f"{p.name}={repr(raw_val)}")
        args.append(_cc_coerce(p.name, raw_val))

    print(f"[Auto-Run] {fn_name}({', '.join(display_args)})")
    res = fn(*args)
    formatted = _cc_format_out(res)
    print(f"Output: {formatted}")
    exp = ${expectedJson}
    if exp:
        print(f"Expected: {exp}")

_cc_run()
`;

  return `${code}\n${harness}`;
}

function buildJavaScriptHarness(code, stdin, problem) {
  const rawInput = (stdin && stdin.trim()) ? stdin.trim() : (problem?.exampleInput || '');
  const expected = problem?.exampleOutput ? String(problem.exampleOutput) : '';

  // Extract last top-level function name or arrow function const/let/var name
  let fnName = null;
  const fnMatches = [...code.matchAll(/(?:^|\n)\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g)];
  const arrowMatches = [...code.matchAll(/(?:^|\n)\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(([^)]*)\)|([A-Za-z_$][\w$]*))\s*=>/g)];

  let params = [];
  if (fnMatches.length > 0) {
    const last = fnMatches[fnMatches.length - 1];
    fnName = last[1];
    params = last[2].split(',').map(s => s.trim().split('=')[0].trim()).filter(Boolean);
  } else if (arrowMatches.length > 0) {
    const last = arrowMatches[arrowMatches.length - 1];
    fnName = last[1];
    const pStr = last[2] ?? last[3] ?? '';
    params = pStr.split(',').map(s => s.trim().split('=')[0].trim()).filter(Boolean);
  }

  if (!fnName) return code;

  const defineListNode = /\bclass\s+ListNode\b|\bfunction\s+ListNode\b/.test(code) ? '' : `
function ListNode(val, next) {
  this.val = (val === undefined ? 0 : val);
  this.next = (next === undefined ? null : next);
}
`;

  const harness = `
// --- CollabCode Auto-Run Harness ---
${defineListNode}
function _ccToList(arr) {
  if (!Array.isArray(arr)) return arr;
  const dummy = new ListNode(0);
  let cur = dummy;
  for (const v of arr) { cur.next = new ListNode(v); cur = cur.next; }
  return dummy.next;
}
function _ccFromList(node) {
  const out = [], seen = new Set();
  while (node && !seen.has(node)) { seen.add(node); out.push(node.val); node = node.next; }
  return out;
}
function _ccDefault(name) {
  const n = name.toLowerCase();
  if (n.includes('head') || n.includes('list') || n === 'l1' || n === 'l2') return [1, 2, 3, 4, 5];
  if (n.includes('nums') || n.includes('arr')) return [2, 7, 11, 15];
  if (n.includes('target') || n === 'k') return 9;
  if (n === 's' || n === 'str') return 'abcabcbb';
  if (n === 'n') return 5;
  return [1, 2, 3];
}
function _ccParseVal(s) {
  try { return JSON.parse(s); } catch { return s.replace(/^['"]|['"]$/g, ''); }
}
(function _ccRun() {
  const raw = ${JSON.stringify(rawInput)};
  const paramNames = ${JSON.stringify(params)};
  const named = {}, pos = [];
  if (raw) {
    let buf = '', depth = 0, q = null;
    const parts = [];
    for (const ch of raw) {
      if (q) { buf += ch; if (ch === q) q = null; }
      else if (ch === '"' || ch === "'") { q = ch; buf += ch; }
      else if ('([{'.includes(ch)) { depth++; buf += ch; }
      else if (')]}'.includes(ch)) { depth = Math.max(0, depth - 1); buf += ch; }
      else if ((ch === ',' || ch === '\\n') && depth === 0) { if (buf.trim()) parts.push(buf.trim()); buf = ''; }
      else buf += ch;
    }
    if (buf.trim()) parts.push(buf.trim());
    for (const p of parts) {
      const m = p.match(/^([A-Za-z_$][\\w$]*)\\s*=\\s*(.+)$/);
      if (m) named[m[1]] = _ccParseVal(m[2]);
      else pos.push(_ccParseVal(p));
    }
  }
  let posIdx = 0;
  const rawArgs = paramNames.map(p => (p in named ? named[p] : (posIdx < pos.length ? pos[posIdx++] : _ccDefault(p))));
  const args = rawArgs.map((v, i) => {
    const n = paramNames[i].toLowerCase();
    return Array.isArray(v) && (n.includes('head') || n.includes('list') || n === 'l1' || n === 'l2') ? _ccToList(v) : v;
  });
  console.log('[Auto-Run] ${fnName}(' + paramNames.map((p, i) => p + '=' + JSON.stringify(rawArgs[i])).join(', ') + ')');
  const res = ${fnName}(...args);
  const out = (res && typeof res === 'object' && 'val' in res && 'next' in res) ? _ccFromList(res) : res;
  console.log('Output:', JSON.stringify(out));
  const exp = ${JSON.stringify(expected)};
  if (exp) console.log('Expected:', exp);
})();
`;

  return `${code}\n${harness}`;
}

/**
 * Prepare code for execution.
 * Returns { code, stdin, autoWrapped }
 */
function prepareExecutableCode(sourceCode, languageId, stdin = '', problem = null) {
  const code = sourceCode || '';
  const langId = Number(languageId);

  if (langId === 71 && !hasPythonDriver(code)) {
    return {
      code: buildPythonHarness(code, stdin, problem),
      stdin: '',
      autoWrapped: true
    };
  }

  if (langId === 63 && !hasJavaScriptDriver(code)) {
    return {
      code: buildJavaScriptHarness(code, stdin, problem),
      stdin: '',
      autoWrapped: true
    };
  }

  return {
    code,
    stdin: stdin || '',
    autoWrapped: false
  };
}

module.exports = { prepareExecutableCode };

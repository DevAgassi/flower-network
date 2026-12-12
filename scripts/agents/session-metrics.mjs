// Token metrics of one feature from the local Claude Code transcripts: the
// main conversation and every subagent, split by feature phase, with the
// tool results that cost the most context. Optionally appends the feature's
// row to docs/process/agents-metrics.csv.
//
//   node scripts/agents/session-metrics.mjs --feature PLT-21
//   node scripts/agents/session-metrics.mjs --from 2026-12-06T09:00Z [--to …]
//   … --append --setup "…" --findings "…" --rework "…"
//
// The window starts at the session of the feature — the last `/clear` before
// the first transcript entry on a branch `feat/<feature>-*`, else the first
// tool call naming the feature, else that entry — or at --from, and ends at
// the branch's last entry (or at --to). Costs are
// estimates at the list prices below, the same as earlier rows of the log.
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CSV = join(ROOT, 'docs', 'process', 'agents-metrics.csv');
const PRICES = {
  opus: { in: 4, out: 20 },
  sonnet: { in: 2, out: 10 },
  haiku: { in: 0.1, out: 0.5 },
};

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  if (!key.startsWith('--')) continue;
  const value = process.argv[i + 1];
  if (value === undefined || value.startsWith('--')) args[key.slice(2)] = true;
  else ((args[key.slice(2)] = value), i++);
}
if (!args.feature && !args.from) {
  console.error(
    'Usage: session-metrics.mjs --feature <ID> | --from <ISO> [--to <ISO>] [--append --setup … --findings … --rework …]',
  );
  process.exit(1);
}

/** Claude Code keeps a project's transcripts in a folder named after its path. */
function transcriptsDir() {
  const base = join(homedir(), '.claude', 'projects');
  const name = ROOT.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
  const dir =
    existsSync(base) && readdirSync(base).find((d) => d.toLowerCase() === name);
  if (!dir) throw new Error(`No transcripts for ${ROOT} under ${base}`);
  return join(base, dir);
}

function jsonlFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return jsonlFiles(path);
    return name.endsWith('.jsonl') ? [path] : [];
  });
}

function readRows(file) {
  const rows = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      // A line cut by a crash: skip it.
    }
  }
  return rows;
}

const family = (model = '') =>
  ['opus', 'sonnet', 'haiku'].find((f) => model.includes(f)) ?? 'other';
const sizeOf = (content) =>
  typeof content === 'string'
    ? content.length
    : Array.isArray(content)
      ? content.reduce(
          (n, c) =>
            n +
            (c?.type === 'text'
              ? c.text.length
              : c?.type === 'image'
                ? 6000
                : JSON.stringify(c).length),
          0,
        )
      : JSON.stringify(content ?? '').length;

/** What a tool result was for, to see where context goes. */
function category(name, input = {}) {
  if (name === 'Read') {
    const p = String(input.file_path ?? '').replace(/\\/g, '/');
    if (p.includes('/memory/')) return 'read memory';
    if (p.endsWith('.md')) return 'read docs';
    return input.offset || input.limit
      ? 'read code (range)'
      : 'read code (whole file)';
  }
  if (name !== 'Bash' && name !== 'PowerShell') return name;
  const c = String(input.command ?? '').replace(
    /^(\s*cd [^&;]+(&&|;)\s*)+/,
    '',
  );
  if (/\.claude[\\/]projects|\.jsonl/.test(c))
    return 'shell: transcripts/memory';
  if (/test:e2e|e2e-spec/.test(c)) return 'shell: e2e';
  if (
    /\b(typecheck|lint|vitest|prettier|format|docs:check|rules:check|build)\b/.test(
      c,
    )
  )
    return 'shell: checks';
  if (/^git (diff|show)/.test(c)) return 'shell: git diff/show';
  if (/^git\b/.test(c)) return 'shell: git other';
  if (/^gh (issue|pr) view|^gh api/.test(c)) return 'shell: gh read';
  if (/^gh\b/.test(c)) return 'shell: gh write';
  if (/^(sed|cat|head|tail|awk|nl|wc)\b/.test(c)) return 'shell: read file';
  if (/^(grep|rg|find|ls)\b/.test(c)) return 'shell: search';
  if (/db:seed|db:verify|psql|docker/.test(c)) return 'shell: db/seed';
  return 'shell: other';
}

const files = jsonlFiles(transcriptsDir());
let from = args.from ? new Date(args.from) : null;
let to = args.to ? new Date(args.to) : null;
if (args.feature && (!from || !to)) {
  // The feature's window: its first and last entry on its branch, so the
  // next feature of the same conversation is not counted.
  const prefix = `feat/${String(args.feature).toLowerCase()}-`;
  let first = null;
  let last = null;
  for (const file of files) {
    for (const row of readRows(file)) {
      if (
        row.timestamp &&
        String(row.gitBranch ?? '')
          .toLowerCase()
          .startsWith(prefix)
      ) {
        const t = new Date(row.timestamp);
        if (!first || t < first) first = t;
        if (!last || t > last) last = t;
      }
    }
  }
  if (!first)
    throw new Error(`No transcript entry on a branch feat/${args.feature}-*`);
  from ??= sessionStart(first, String(args.feature));
  to ??= last;
}

/**
 * The branch is created after the analysis, so the feature's session starts
 * earlier: at the last `/clear` before the branch's first entry, else at the
 * first tool call that names the feature ID, in the same conversation.
 */
function sessionStart(branchStart, feature) {
  const id = feature.toLowerCase();
  const ownBranch = `feat/${id}-`;
  let start = branchStart;
  for (const file of files) {
    if (file.includes('subagents')) continue;
    const rows = readRows(file).filter(
      (r) =>
        r.timestamp && !r.isSidechain && new Date(r.timestamp) <= branchStart,
    );
    // Only the conversation that went on to create the branch.
    if (!rows.length || branchStart - new Date(rows.at(-1).timestamp) > 60_000)
      continue;
    let clear = null;
    let mention = null;
    for (const row of rows) {
      const t = new Date(row.timestamp);
      const branch = String(row.gitBranch ?? '').toLowerCase();
      // Work on another feature's branch ends any earlier candidate.
      if (branch.startsWith('feat/') && !branch.startsWith(ownBranch)) {
        clear = null;
        mention = null;
        continue;
      }
      const content = row.message?.content;
      // A typed command is a user row with string content; tool results are arrays.
      if (
        row.type === 'user' &&
        typeof content === 'string' &&
        content.includes('<command-name>/clear</command-name>')
      ) {
        clear = t;
        mention = null;
      }
      if (
        !mention &&
        row.type === 'assistant' &&
        Array.isArray(content) &&
        content.some(
          (c) =>
            c?.type === 'tool_use' &&
            JSON.stringify(c.input ?? {})
              .toLowerCase()
              .includes(id),
        )
      )
        mention = t;
    }
    const candidate = clear ?? mention;
    if (candidate && candidate < start) start = candidate;
  }
  return start;
}
to ??= new Date(8.64e15);

const inWindow = (row) =>
  row.timestamp &&
  new Date(row.timestamp) >= from &&
  new Date(row.timestamp) <= to;
const main = { calls: 0, cacheRead: 0, cost: 0, byFamily: {} };
const agents = {};
const phases = {};
const carried = {};
const cost = (fam, u) => {
  const p = PRICES[fam];
  if (!p) return 0;
  const write = u.cache_creation_input_tokens ?? 0;
  return (
    ((u.input_tokens ?? 0) * p.in +
      (u.cache_read_input_tokens ?? 0) * p.in * 0.1 +
      write * p.in * 1.25 +
      (u.output_tokens ?? 0) * p.out) /
    1e6
  );
};

for (const file of files) {
  const isAgent = file.includes('subagents');
  let agentType = 'agent';
  if (isAgent) {
    try {
      agentType =
        JSON.parse(readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8'))
          .agentType ?? 'agent';
    } catch {
      agentType = basename(file, '.jsonl');
    }
  }
  const rows = readRows(file).filter((r) => !r.isSidechain || isAgent);
  const seen = new Set();
  const pending = new Map();
  const results = [];
  let calls = 0;
  let phase = '1 analysis, issue, brief';
  for (const row of rows) {
    const m = row.message ?? {};
    if (row.type === 'assistant' && inWindow(row)) {
      for (const c of m.content ?? []) {
        if (c?.type !== 'tool_use') continue;
        pending.set(c.id, [c.name, c.input ?? {}]);
        if (isAgent) continue;
        const sub = c.input?.subagent_type;
        if (
          c.name === 'Agent' &&
          sub === 'implementer' &&
          phase.startsWith('1')
        )
          phase = '2 implementation';
        if (
          c.name === 'Agent' &&
          /reviewer|check-runner/.test(sub ?? '') &&
          phase.startsWith('2')
        )
          phase = '3 review, fixes, docs';
        if (
          c.name === 'Bash' &&
          /git commit|gh pr create/.test(c.input?.command ?? '') &&
          phase[0] < '4'
        )
          phase = '4 ship, CI, handoff';
      }
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      const u = m.usage ?? {};
      const fam = family(m.model);
      const context =
        (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      calls++;
      if (isAgent) {
        const a = (agents[`${agentType} (${fam})`] ??= {
          calls: 0,
          cacheRead: 0,
          cost: 0,
        });
        a.calls++;
        a.cacheRead += u.cache_read_input_tokens ?? 0;
        a.cost += cost(fam, u);
      } else {
        main.calls++;
        main.cacheRead += u.cache_read_input_tokens ?? 0;
        main.cost += cost(fam, u);
        const p = (phases[phase] ??= { calls: 0, context: 0 });
        p.calls++;
        p.context += context;
      }
    } else if (row.type === 'user' && !isAgent && Array.isArray(m.content)) {
      for (const c of m.content) {
        if (c?.type === 'tool_result' && pending.has(c.tool_use_id)) {
          const [name, input] = pending.get(c.tool_use_id);
          results.push([calls, category(name, input), sizeOf(c.content) / 3.5]);
        }
      }
    }
  }
  // A result is read again by every later call of the same conversation.
  for (const [at, cat, tokens] of results)
    carried[cat] = (carried[cat] ?? 0) + tokens * Math.max(calls - at, 1);
}

const M = (n) => `${(n / 1e6).toFixed(2)}M`;
const agentCost = Object.values(agents).reduce((s, a) => s + a.cost, 0);
const total = main.cost + agentCost;
console.log(
  `Window ${from.toISOString()} .. ${to.getTime() > 8e15 ? 'now' : to.toISOString()}`,
);
console.log(
  `Main: ${main.calls} calls, ${M(main.cacheRead)} cache read, ~$${main.cost.toFixed(2)}`,
);
for (const [k, a] of Object.entries(agents).sort(
  (x, y) => y[1].cacheRead - x[1].cacheRead,
)) {
  console.log(
    `  ${k.padEnd(28)} ${String(a.calls).padStart(4)} calls ${M(a.cacheRead).padStart(7)} ~$${a.cost.toFixed(2)}`,
  );
}
console.log(`Estimated total ~$${total.toFixed(2)}\n\nMain context by phase:`);
const phaseTotal =
  Object.values(phases).reduce((s, p) => s + p.context, 0) || 1;
for (const [k, p] of Object.entries(phases).sort()) {
  console.log(
    `  ${k.padEnd(26)} ${String(p.calls).padStart(4)} calls ${String(Math.round((100 * p.context) / phaseTotal)).padStart(3)}%  avg ${Math.round(p.context / p.calls / 1e3)}k/call`,
  );
}
const carriedTotal = Object.values(carried).reduce((s, v) => s + v, 0) || 1;
console.log('\nTool results in the main context (size × later calls):');
for (const [k, v] of Object.entries(carried)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 8)) {
  console.log(
    `  ${k.padEnd(28)} ${M(v).padStart(7)} ${String(Math.round((100 * v) / carriedTotal)).padStart(3)}%`,
  );
}

if (args.append) {
  const agentText = Object.entries(agents)
    .map(([k, a]) => `${k} ${a.calls} calls / ${M(a.cacheRead)}`)
    .join('; ');
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const row = [
    new Date().toISOString().slice(0, 10),
    args.feature ?? '',
    args.setup ?? '',
    `${main.calls} / ${M(main.cacheRead)}`,
    agentText || 'none',
    `~$${total.toFixed(2)}`,
    args.findings ?? '',
    args.rework ?? '',
  ];
  appendFileSync(CSV, `${row.map(cell).join(',')}\n`);
  console.log(`\nAppended to ${CSV}`);
}

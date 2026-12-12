// Prints what the start of a feature needs, compactly, in one call:
// the ROADMAP row and its dependencies, the GitHub issue, the module's
// documents with sizes, the lessons of the module journal, the titles of the
// platform journal, the decisions (ADR) and the sections of docs/architecture.md
// with line ranges. Read only.
//
//   node scripts/agents/feature-context.mjs STF-04 [--no-issue]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const id = process.argv[2]?.toUpperCase();
const withIssue = !process.argv.includes('--no-issue');
if (!id || !/^[A-Z]+-\d+$/.test(id)) {
  console.error('Usage: feature-context.mjs <FEATURE-ID> [--no-issue]');
  process.exit(1);
}

const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const show = (path) => relative(ROOT, path).split(sep).join('/');
const heading = (title) => console.log(`\n## ${title}\n`);

// ROADMAP rows: | ID | epic | description | depends on | status | issue |
const rows = new Map();
for (const line of read('ROADMAP.md').split('\n')) {
  const m = line.match(/^\|\s*([A-Z]+-\d+)\s*\|(.*)\|\s*$/);
  if (!m) continue;
  const cells = m[2].split('|').map((c) => c.trim());
  rows.set(m[1], {
    epic: cells[0],
    text: cells[1],
    deps: cells[2],
    status: cells[3],
    issue: cells[4],
  });
}
const row = rows.get(id);
if (!row) {
  console.error(`${id} is not in ROADMAP.md`);
  process.exit(1);
}
const config = JSON.parse(read('roadmap.config.json'));
const module = config.modules[id.split('-')[0]]?.name ?? 'platform';
const issueNumber = row.issue.match(/#(\d+)/)?.[1];

console.log(`# ${id} — ${row.text}`);
console.log(
  `module ${module} · epic ${row.epic} · status ${row.status} · issue ${issueNumber ? `#${issueNumber}` : 'none'}`,
);
const branch = execFileSync('git', ['branch', '--show-current'], {
  cwd: ROOT,
  encoding: 'utf8',
}).trim();
const dirty = execFileSync('git', ['status', '--short'], {
  cwd: ROOT,
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean).length;
console.log(`git: on ${branch}, ${dirty} changed path(s)`);

heading('Dependencies');
const deps = row.deps === '—' ? [] : row.deps.split(/,\s*/);
if (!deps.length) console.log('none');
for (const dep of deps) {
  const d = rows.get(dep);
  console.log(
    d
      ? `- ${dep} [${d.status}] ${d.text} ${d.issue}`
      : `- ${dep} (not in ROADMAP)`,
  );
}
const dependants = [...rows].filter(([, r]) =>
  r.deps.split(/,\s*/).includes(id),
);
if (dependants.length) {
  console.log(
    `\nBlocks: ${dependants.map(([k, r]) => `${k} [${r.status}]`).join(', ')}`,
  );
}

if (withIssue && issueNumber) {
  heading(`Issue #${issueNumber}`);
  try {
    const issue = JSON.parse(
      execFileSync(
        'gh',
        ['issue', 'view', issueNumber, '--json', 'title,state,body'],
        { cwd: ROOT, encoding: 'utf8' },
      ),
    );
    console.log(`${issue.title} (${issue.state})\n`);
    console.log(
      issue.body.trim() ||
        '(empty body: rewrite it before starting — see docs/process/workflow.md)',
    );
  } catch (error) {
    console.log(`gh failed: ${String(error.message).split('\n')[0]}`);
  }
}

heading(`Documents of ${module}`);
const docsDir = join(ROOT, 'docs', 'modules', module);
const mdFiles = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return mdFiles(path);
    return name.endsWith('.md') ? [path] : [];
  });
if (!existsSync(docsDir))
  console.log('none yet: the first feature of the module creates the folder');
else {
  for (const file of mdFiles(docsDir)) {
    const text = readFileSync(file, 'utf8');
    const title = text.match(/^title:\s*(.+)$/m)?.[1] ?? '';
    console.log(
      `- ${show(file)} (${(text.length / 1024).toFixed(1)} KB) ${title}`,
    );
  }
}

/** `### title` entries of a journal with their lesson line. */
function journal(path, lessons) {
  if (!existsSync(join(ROOT, path))) return;
  const text = read(path);
  for (const entry of text.split(/^### /m).slice(1)) {
    const title = entry.split('\n')[0];
    const lesson = entry.match(/\*\*Lesson:\*\*\s*(.+)/)?.[1];
    console.log(lessons && lesson ? `- ${title}: ${lesson}` : `- ${title}`);
  }
}
heading(`Lessons — docs/modules/${module}/journal.md`);
journal(`docs/modules/${module}/journal.md`, true);
if (module !== 'platform') {
  heading(
    'Platform journal titles (read an entry with grep -n when it applies)',
  );
  journal('docs/modules/platform/journal.md', false);
}

heading('Decisions (docs/decisions)');
const decisionsDir = join(ROOT, 'docs', 'decisions');
const adrs = existsSync(decisionsDir)
  ? readdirSync(decisionsDir)
      .filter((name) => /^ADR-.*\.md$/.test(name))
      .sort()
  : [];
if (!adrs.length) console.log('(none yet)');
for (const name of adrs) {
  const text = readFileSync(join(decisionsDir, name), 'utf8');
  const title = text.match(/^title:\s*(.+)$/m)?.[1] ?? '';
  const status =
    text.match(/^status:\s*(.+)$/m)?.[1] ??
    text.match(/\*\*Status:\*\*\s*(.+)/)?.[1] ??
    'unknown';
  console.log(`- ${name}: ${title} [${status.trim()}]`);
}

heading(
  'docs/architecture.md sections (sed -n START,ENDp docs/architecture.md)',
);
if (!existsSync(join(ROOT, 'docs', 'architecture.md')))
  console.log('(none yet)');
else {
  const lines = read('docs/architecture.md').split('\n');
  const marks = lines.flatMap((line, i) =>
    /^## /.test(line) ? [[i + 1, line]] : [],
  );
  marks.forEach(([start, line], i) => {
    const end = (marks[i + 1]?.[0] ?? lines.length + 1) - 1;
    console.log(
      `${String(start).padStart(4)}-${String(end).padEnd(4)} ${line}`,
    );
  });
}

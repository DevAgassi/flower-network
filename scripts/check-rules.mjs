// Checks code rules from CLAUDE.md that the compiler and the linter miss and
// that review found broken more than once. Heuristic, line based, fast:
// - no `this.db` inside a `.transaction(` callback (a second pool connection
//   while the transaction holds locks; PRC-02, NTF-02);
// - every `@ApiQuery({ ... })` has a `description` (PRC-01);
// - no `console.*` in app code outside the CLI entry points;
// - no direct environment reads outside the config modules;
// - no regex literal that lost its backslashes in a shell write (`d{2}`
//   where `\d{2}` was meant; FUL-03).
// A line can opt out with a trailing `// rules-allow: <rule>` comment and a
// reason. Exit code 1 lists every problem as file:line.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SOURCE_DIRS = ['apps/api/src', 'apps/web/src', 'apps/admin/src'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.output', '.tanstack']);
const ENV_READ = ['process', 'env'].join('.');

/** CLI entry points and boot code that print to the terminal on purpose. */
const CONSOLE_ALLOWED = new Set([
  'apps/api/src/bootstrap.ts',
  'apps/api/src/migrate.ts',
  'apps/api/src/identity/create-setup-code.ts',
  'apps/api/src/identity/create-user.ts',
  'apps/api/src/observability/tracing.ts',
  'apps/api/src/openapi/generate.ts',
  'apps/api/src/seed/content.ts',
  'apps/api/src/seed/seed.ts',
  'apps/api/src/seed/verify.ts',
  'apps/admin/src/server-plugins/validate-env.ts',
  'apps/web/src/server-plugins/validate-env.ts',
]);

/** The only modules that read the process environment. */
const ENV_ALLOWED = new Set([
  'apps/api/src/config/env-files.ts',
  'apps/admin/src/env.server.ts',
  'apps/web/src/env.server.ts',
]);

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP_DIRS.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    if (!/\.tsx?$/.test(name) || /\.(spec|test)\.tsx?$/.test(name)) return [];
    if (name.endsWith('.gen.ts')) return [];
    return [path];
  });
}

const display = (file) => relative(ROOT, file).split(sep).join('/');
const allowed = (line, rule) => line.includes(`rules-allow: ${rule}`);

/**
 * Replaces string, template and comment contents with spaces, keeping line
 * breaks, so bracket counting and searches see code only.
 */
function codeOnly(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') {
        out += ' ';
        i++;
      }
    } else if (c === '/' && next === '*') {
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += '  ';
      i += 2;
    } else if (c === "'" || c === '"' || c === '`') {
      out += c;
      i++;
      while (i < text.length && text[i] !== c) {
        if (text[i] === '\\') {
          out += '  ';
          i += 2;
          continue;
        }
        out += text[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

function checkDbInTransaction(file, text, code, lines, problems) {
  for (const match of code.matchAll(/\.transaction\(/g)) {
    let depth = 0;
    let end = match.index + match[0].length - 1;
    for (; end < code.length; end++) {
      if (code[end] === '(') depth++;
      else if (code[end] === ')' && --depth === 0) break;
    }
    const body = code.slice(match.index + match[0].length, end);
    for (const use of body.matchAll(/this\.db\b(?!\.transaction)/g)) {
      const line = lineOf(code, match.index + match[0].length + use.index);
      if (allowed(lines[line - 1], 'db-in-tx')) continue;
      problems.push(
        `${display(file)}:${line}: this.db inside a transaction callback — use tx (or pass tx to the helper)`,
      );
    }
  }
}

function checkApiQueryDescription(file, code, lines, problems) {
  for (const match of code.matchAll(/@ApiQuery\(\{/g)) {
    const end = code.indexOf('})', match.index);
    const block = code.slice(match.index, end);
    const line = lineOf(code, match.index);
    if (
      !/\bdescription\s*:/.test(block) &&
      !allowed(lines[line - 1], 'api-query')
    ) {
      problems.push(
        `${display(file)}:${line}: @ApiQuery without a description`,
      );
    }
  }
}

function checkLines(file, code, lines, problems) {
  const name = display(file);
  const codeLines = code.split('\n');
  codeLines.forEach((codeLine, i) => {
    const line = lines[i];
    if (
      /\bconsole\.(log|info|warn|error|debug)\(/.test(codeLine) &&
      !CONSOLE_ALLOWED.has(name) &&
      !allowed(line, 'console')
    ) {
      problems.push(
        `${name}:${i + 1}: console.* in app code — use Nest's Logger`,
      );
    }
    if (
      codeLine.includes(ENV_READ) &&
      !ENV_ALLOWED.has(name) &&
      !allowed(line, 'env')
    ) {
      problems.push(
        `${name}:${i + 1}: environment read outside the config modules — use AppConfigService / getServerEnv()`,
      );
    }
    // A regex literal (a `/` after `(`, `=`, `,`, `:` or `return`) whose
    // quantifier follows a bare d, s or w: `/^d{2}:d{2}$/`.
    for (const regex of line.matchAll(
      /(?:[(=,:]|return)\s*\/((?:[^/\\\n]|\\.)+)\/[dgimsuvy]*/g,
    )) {
      if (
        /(^|[^\\a-z])[dsw](\{\d|\+)/.test(regex[1]) &&
        !allowed(line, 'regex')
      ) {
        problems.push(
          `${name}:${i + 1}: regex ${regex[0].trim()} looks like it lost its backslashes (\\d, \\s, \\w)`,
        );
      }
    }
  });
}

const problems = [];
for (const dir of SOURCE_DIRS) {
  for (const file of sourceFiles(join(ROOT, dir))) {
    const text = readFileSync(file, 'utf8');
    const code = codeOnly(text);
    const lines = text.split('\n');
    if (file.includes(`${sep}api${sep}`)) {
      checkDbInTransaction(file, text, code, lines, problems);
      checkApiQueryDescription(file, code, lines, problems);
    }
    checkLines(file, code, lines, problems);
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(
    `\n${problems.length} rule problem(s). See CLAUDE.md → Code rules.`,
  );
  process.exit(1);
}
console.log('Code rules: no problems.');

// PostToolUse hook (Write, Edit, MultiEdit): keeps a changed repository file
// in the shape CI expects, so no check fails on it later.
// - CRLF → LF (the repository is `eol=lf`; docs-writer left CRLF in FUL-02);
// - Prettier with the repository config, unless .prettierignore skips the file
//   or it does not parse yet (an edit in the middle of a change);
// - U+FFFD (a broken character, INV-02) is reported back with exit code 2,
//   because only the author knows what the character should have been.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..', '..');

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
const raw = input?.tool_input?.file_path;
if (!raw) process.exit(0);
const file = resolve(String(raw));
const rel = relative(ROOT, file);
if (
  rel.startsWith('..') ||
  rel.split(sep).includes('node_modules') ||
  !existsSync(file)
) {
  process.exit(0);
}

let text = readFileSync(file, 'utf8');
const original = text;
if (text.includes('\r\n')) text = text.replace(/\r\n/g, '\n');

try {
  const require = createRequire(join(ROOT, 'package.json'));
  // `require.resolve` finds the CommonJS entry: its API is the default export.
  const loaded = await import(pathToFileURL(require.resolve('prettier')).href);
  const prettier = loaded.default ?? loaded;
  const info = await prettier.getFileInfo(file, {
    ignorePath: join(ROOT, '.prettierignore'),
  });
  if (!info.ignored && info.inferredParser) {
    const config = (await prettier.resolveConfig(file)) ?? {};
    text = await prettier.format(text, { ...config, filepath: file });
  }
} catch {
  // Unparsable for now or Prettier missing: leave the formatting to the next edit.
}

if (text !== original) writeFileSync(file, text);

const broken = text
  .split('\n')
  .flatMap((line, i) => (line.includes('�') ? [i + 1] : []));
if (broken.length) {
  process.stderr.write(
    `${rel.split(sep).join('/')} contains U+FFFD (a broken character) on line(s) ${broken.slice(0, 10).join(', ')}. ` +
      'Replace it with the intended character (often an en dash, a quote or Cyrillic text).\n',
  );
  process.exit(2);
}
process.exit(0);

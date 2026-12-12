// PreToolUse hook (Bash, PowerShell): refuses shell commands that write a
// source file through a redirect, `tee` or a PowerShell content cmdlet.
// Shell writes lose backslashes in unquoted heredocs and quoted strings
// (FUL-03: an HH:MM regex became `d{2}` and every request failed) and skip
// the format hook that runs after the Write and Edit tools.
// Exit code 2 sends the message back to the agent, which then uses Write.
import { readFileSync } from 'node:fs';

const CODE = String.raw`[\w./$\-{}"']*\.(?:ts|tsx|mts|cts|js|mjs|cjs|jsx|sql)\b`;
const PATTERNS = [
  // ` > file.ts`, ` >> file.ts`, ` >| file.ts` after whitespace: not `2>`,
  // `&>`, `=>`, `->` or a `<placeholder>/path.ts` in a text.
  new RegExp(String.raw`(?:^|\s)>{1,2}\|?\s*` + CODE),
  new RegExp(String.raw`\btee\s+(?:-a\s+)?` + CODE),
  new RegExp(
    String.raw`\b(?:Set-Content|Add-Content|Out-File)\b[^|;]*?` + CODE,
    'i',
  ),
];

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
const command = String(input?.tool_input?.command ?? '');
const hit = PATTERNS.map((p) => command.match(p)).find(Boolean);
if (hit) {
  process.stderr.write(
    `Blocked: this command writes a source file from the shell (${hit[0].trim()}). ` +
      'Shell writes can strip backslashes from regexes and skip formatting. ' +
      'Write the file with the Write tool (or change it with Edit) instead; ' +
      'scripts that patch files may stay in python/node, but the code they insert must not pass through shell quoting.\n',
  );
  process.exit(2);
}
process.exit(0);

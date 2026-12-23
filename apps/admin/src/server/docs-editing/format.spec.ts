import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundledFiles } from '#/server/docs';
import { PRETTIER_OPTIONS, formatDoc } from './format';

describe('formatDoc', () => {
  it('uses the options of the repository', () => {
    const root = join(import.meta.dirname, '../../../../..');
    expect(JSON.parse(readFileSync(join(root, '.prettierrc'), 'utf8'))).toEqual(
      PRETTIER_OPTIONS,
    );
  });

  // The documents pass `format:check`, so formatting must leave every one of
  // them alone: a difference here would show up as noise in a pull request.
  it('leaves every document of the repository as it is', async () => {
    const changed: string[] = [];
    for (const [file, raw] of bundledFiles()) {
      if ((await formatDoc(raw)) !== raw) changed.push(file);
    }
    expect(changed).toEqual([]);
  }, 60_000);

  it('aligns a table whose cell became longer, and formats code blocks', async () => {
    const raw = [
      '| A | B |',
      '| - | - |',
      '| longer cell | b |',
      '',
      '```ts',
      'const a = "x"',
      '```',
      '',
    ].join('\n');
    expect(await formatDoc(raw)).toBe(
      [
        '| A           | B   |',
        '| ----------- | --- |',
        '| longer cell | b   |',
        '',
        '```ts',
        "const a = 'x';",
        '```',
        '',
      ].join('\n'),
    );
  });
});

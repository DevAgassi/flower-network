/**
 * Ukrainian to Latin transliteration by the official table (Cabinet of
 * Ministers resolution No. 55 of 27.01.2010) and slug building on top of it.
 */

/** Letters that do not depend on their position in the word. */
const PLAIN: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'h',
  ґ: 'g',
  д: 'd',
  е: 'e',
  ж: 'zh',
  з: 'z',
  и: 'y',
  і: 'i',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
};

/** Letters written differently at the start of a word: [start, elsewhere]. */
const BY_POSITION: Record<string, readonly [string, string]> = {
  є: ['ye', 'ie'],
  ї: ['yi', 'i'],
  й: ['y', 'i'],
  ю: ['yu', 'iu'],
  я: ['ya', 'ia'],
};

/** Soft sign and apostrophes are not written. */
const DROPPED = new Set(['ь', "'", '’', 'ʼ', '`']);

const WORD_CHAR = /[\p{L}\p{N}]/u;

/** Transliterates Ukrainian letters; everything else is kept as it is (lowercased). */
export function transliterate(text: string): string {
  const chars = [...text.toLowerCase()];
  let out = '';
  let inWord = false;
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i];
    // Dropped marks do not end the word: "знам'янка" is one word.
    if (DROPPED.has(char)) continue;
    if (char === 'з' && chars[i + 1] === 'г') {
      out += 'zgh';
      i += 1;
      inWord = true;
      continue;
    }
    const byPosition = BY_POSITION[char];
    out += byPosition ? byPosition[inWord ? 1 : 0] : (PLAIN[char] ?? char);
    inWord = WORD_CHAR.test(char);
  }
  return out;
}

/**
 * URL-safe slug (`a-z`, `0-9`, single hyphens) from a name in Ukrainian or
 * Latin. Cut to `maxLength` without a trailing hyphen; empty when nothing
 * usable is left.
 */
export function slugify(text: string, maxLength = 200): string {
  return transliterate(text)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, maxLength)
    .replace(/-+$/, '');
}

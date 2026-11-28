import {
  type MessageFormatElement,
  TYPE,
  parse,
} from '@formatjs/icu-messageformat-parser';

type Catalog = { [key: string]: unknown };

function isCatalog(value: unknown): value is Catalog {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Dotted path -> message string for every leaf; non-strings are reported. */
function flatten(
  catalog: Catalog,
  prefix: string,
  out: Map<string, unknown>,
): Map<string, unknown> {
  for (const [key, value] of Object.entries(catalog)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isCatalog(value)) flatten(value, path, out);
    else out.set(path, value);
  }
  return out;
}

function collectArguments(
  elements: MessageFormatElement[],
  names: Set<string>,
): void {
  for (const element of elements) {
    switch (element.type) {
      case TYPE.argument:
      case TYPE.number:
      case TYPE.date:
      case TYPE.time:
        names.add(element.value);
        break;
      case TYPE.select:
      case TYPE.plural:
        names.add(element.value);
        for (const option of Object.values(element.options)) {
          collectArguments(option.value, names);
        }
        break;
      case TYPE.tag:
        names.add(`<${element.value}>`);
        collectArguments(element.children, names);
        break;
      default:
        break;
    }
  }
}

/** Names of the arguments a message uses; throws when it is not valid ICU. */
function argumentNames(message: string): Set<string> {
  const names = new Set<string>();
  collectArguments(parse(message), names);
  return names;
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((name) => b.has(name));
}

function describe(names: Set<string>): string {
  return names.size ? [...names].sort().join(', ') : '(none)';
}

/**
 * Problems of a translation against the base (English) catalog: a key the
 * base lacks, a message that is not valid ICU, or placeholders that differ
 * from the base message. Keys missing in the translation are fine (they
 * fall back to English); see `missingKeys`.
 */
export function checkCatalog(base: object, translation: object): string[] {
  const problems: string[] = [];
  const baseMessages = flatten(base as Catalog, '', new Map());
  const messages = flatten(translation as Catalog, '', new Map());
  for (const [key, message] of messages) {
    const baseMessage = baseMessages.get(key);
    if (baseMessage === undefined) {
      problems.push(`${key}: key does not exist in the base catalog`);
      continue;
    }
    if (typeof message !== 'string') {
      problems.push(`${key}: message must be a string`);
      continue;
    }
    let names: Set<string>;
    try {
      names = argumentNames(message);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      problems.push(`${key}: invalid ICU message (${reason})`);
      continue;
    }
    if (typeof baseMessage !== 'string') {
      problems.push(`${key}: base catalog has a group here, not a message`);
      continue;
    }
    let baseNames: Set<string>;
    try {
      baseNames = argumentNames(baseMessage);
    } catch {
      // The base catalog is checked on its own (checkCatalog(base, base)).
      continue;
    }
    if (!sameSet(names, baseNames)) {
      problems.push(
        `${key}: arguments differ from the base message (expected ${describe(baseNames)}, found ${describe(names)})`,
      );
    }
  }
  return problems;
}

/** Dotted keys present in the base catalog but absent in the translation. */
export function missingKeys(base: object, translation: object): string[] {
  const messages = flatten(translation as Catalog, '', new Map());
  return [...flatten(base as Catalog, '', new Map()).keys()].filter(
    (key) => !messages.has(key),
  );
}

/** A language's own name, e.g. "English" or its native spelling. */
export function nativeName(tag: string): string {
  const name =
    new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag;
  return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
}

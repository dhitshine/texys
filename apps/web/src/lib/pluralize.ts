const EN_PLURAL_RULES = new Intl.PluralRules('en');

/**
 * Selects the singular or plural English form for `count`.
 */
export function pluralize(count: number, one: string, other: string): string {
  return EN_PLURAL_RULES.select(count) === 'one' ? one : other;
}

/**
 * Formats `count` together with its singular or plural English noun.
 */
export function pluralizeCount(count: number, one: string, other: string): string {
  return `${count} ${pluralize(count, one, other)}`;
}

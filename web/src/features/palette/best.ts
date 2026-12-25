type Finder = { contains: (text: string, wanted: string) => boolean; startsWith: (text: string, wanted: string) => boolean };

/** How well one of these names fits what was typed: 0 is best, and undefined not at all. The start of a name, of a word in it, anywhere. */
export function fit(names: string[], wanted: string, { contains, startsWith }: Finder) {
  if (names.some((name) => startsWith(name, wanted))) return 0;
  if (names.some((name) => name.split(/[\s_.,-]+/).some((word) => startsWith(word, wanted)))) return 1;
  return names.some((name) => contains(name, wanted)) ? 2 : undefined;
}

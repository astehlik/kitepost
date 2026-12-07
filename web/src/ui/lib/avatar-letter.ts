const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The first character of `name` for letter avatars, whole if it is an emoji or a flag. */
export function avatarLetter(name: string): string {
  const [first] = graphemes.segment(name.trim());
  return first ? first.segment.toUpperCase() : '?';
}

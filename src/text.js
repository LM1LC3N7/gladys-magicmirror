// -----------------------------------------------------------------------------
// Texts read from the mirror or from a scene, made safe to show (pure).
// -----------------------------------------------------------------------------

/** Control, invisible and bidirectional characters (written as escapes). */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}]/gu;

/** At most `max` characters (code points), an ellipsis when cut. */
export function cut(text, max) {
  // Twice: a code point is at most two UTF-16 units, nothing longer is walked.
  const points = [...text.slice(0, max * 2 + 2)];
  return points.length > max
    ? `${points
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : text;
}

/** One line, without hidden characters (nor HTML tags). */
export function cleanText(value, max, tags = false) {
  if (typeof value !== 'string') return '';
  let text = value.slice(0, max * 8);
  if (tags) text = text.replace(/<[^<>]*>/g, ' ');
  return cut(
    text
      .replace(/[\t\r\n]/g, ' ')
      .replace(HIDDEN, '')
      .replace(/\s+/g, ' ')
      .trim(),
    max,
  );
}

/** Like cleanText, line breaks kept (the message of a scene). */
export function cleanMessage(value, max) {
  const text = typeof value === 'number' || typeof value === 'boolean' ? String(value) : value;
  if (typeof text !== 'string') return '';
  const lines = text
    .slice(0, max * 8)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\t/g, ' ').replace(HIDDEN, '').trimEnd());
  return cut(
    lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
    max,
  );
}

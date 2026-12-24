/**
 * Count Unicode code points without allocating a spread. A high surrogate
 * paired with a following code unit is one code point; a lone surrogate is one.
 */
export function countCodePoints(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; ) {
    const unit = text.charCodeAt(i);
    const paired = unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length;
    i += paired ? 2 : 1;
    count += 1;
  }
  return count;
}

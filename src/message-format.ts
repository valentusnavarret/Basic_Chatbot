const MAX_MESSAGE_CHARACTERS = 90;

/** Garantiza que cada burbuja tenga como máximo 90 caracteres. */
export function splitIntoShortMessages(value: string, maxLength = MAX_MESSAGE_CHARACTERS): string[] {
  const groups = value
    .split(/\s*\[\[MSG\]\]\s*|\n\s*\n/i)
    .map(group => group.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const output: string[] = [];

  const splitLongSentence = (sentence: string): string[] => {
    const pieces: string[] = [];
    let remaining = sentence.trim();
    while (remaining.length > maxLength) {
      const window = remaining.slice(0, maxLength + 1);
      const naturalBreaks = [...window.matchAll(/[,:;—–]\s+|\s+(?:pero|porque|aunque|y|además|también|así que)\s+/gi)];
      let cut = naturalBreaks.length ? naturalBreaks[naturalBreaks.length - 1].index! : -1;
      if (cut < Math.floor(maxLength * 0.55)) {
        const spaces = [...window.matchAll(/\s+/g)];
        cut = spaces.length ? spaces[spaces.length - 1].index! : -1;
      }
      if (cut <= 0) cut = maxLength;
      const part = remaining.slice(0, cut).trim().replace(/[,:;—–-]+$/, "");
      if (part) pieces.push(part);
      remaining = remaining.slice(cut).trim().replace(/^[,:;—–-]+\s*/, "");
    }
    if (remaining) pieces.push(remaining);
    return pieces;
  };

  for (const group of groups) {
    const sentences = group.match(/[^.!?]+[.!?]+(?:[”’"])?|[^.!?]+$/g)?.map(part => part.trim()).filter(Boolean) || [group];
    let current = "";
    for (const sentence of sentences) {
      if (sentence.length > maxLength) {
        if (current) output.push(current);
        current = "";
        output.push(...splitLongSentence(sentence));
        continue;
      }
      const next = current ? `${current} ${sentence}` : sentence;
      if (next.length > maxLength) {
        if (current) output.push(current);
        current = sentence;
      } else current = next;
    }
    if (current) output.push(current);
  }
  return output;
}

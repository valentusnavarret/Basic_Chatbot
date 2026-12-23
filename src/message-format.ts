const SOFT_MESSAGE_CHARACTERS = 220;

/** Divide por ideas completas. El umbral es orientativo: nunca corta una oración. */
export function splitIntoShortMessages(value: string, maxLength = SOFT_MESSAGE_CHARACTERS): string[] {
  const groups = value.split(/\s*\[\[MSG\]\]\s*|\n\s*\n/i)
    .map(group => group.replace(/\s+/g, " ").trim()).filter(Boolean);
  const output: string[] = [];
  for (const group of groups) {
    const sentences = group.match(/[^.!?]+[.!?]+(?:[”’\"])?|[^.!?]+$/g)?.map(part => part.trim()).filter(Boolean) || [group];
    let current = "";
    for (const sentence of sentences) {
      const next = current ? `${current} ${sentence}` : sentence;
      if (current && next.length > maxLength) { output.push(current); current = sentence; }
      else current = next;
    }
    if (current) output.push(current);
  }
  return output;
}

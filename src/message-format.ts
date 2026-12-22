const MAX_MESSAGE_CHARACTERS = 90;

/** Divide una respuesta en mensajes de hasta 90 caracteres, sin cortar palabras. */
export function splitIntoShortMessages(value: string, maxLength = MAX_MESSAGE_CHARACTERS): string[] {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return [];

  const sentences = normalized.match(/[^.!?]+[.!?]+(?:[”’"])?|[^.!?]+$/g)?.map(part => part.trim()).filter(Boolean) || [normalized];
  const output: string[] = [];
  let current = "";

  const pushCurrent = () => {
    if (current) output.push(current);
    current = "";
  };

  for (const sentence of sentences) {
    if (sentence.length > maxLength) {
      pushCurrent();
      const words = sentence.split(/\s+/);
      let part = "";
      for (const word of words) {
        // Un token excepcionalmente largo se divide para respetar el límite absoluto.
        if (word.length > maxLength) {
          if (part) { output.push(part); part = ""; }
          for (let index = 0; index < word.length; index += maxLength) {
            output.push(word.slice(index, index + maxLength));
          }
          continue;
        }
        const next = part ? `${part} ${word}` : word;
        if (next.length > maxLength) { if (part) output.push(part); part = word; }
        else part = next;
      }
      if (part) output.push(part);
      continue;
    }

    const next = current ? `${current} ${sentence}` : sentence;
    if (next.length > maxLength) { pushCurrent(); current = sentence; }
    else current = next;
  }
  pushCurrent();
  return output;
}

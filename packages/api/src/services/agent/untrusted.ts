// texto que cruza la frontera del agente sin ser de jevi (lo que escribió el titular, nombres de off y de alimentos
// propios, títulos de hevy, la respuesta del agente): sin caracteres de control ni de formato (anchura cero,
// dirección, etiquetas: esconden instrucciones), con los espacios plegados y recortado. el agente lo recibe como un
// campo json, nunca dentro del prompt
const CONTROL_RE = /(?![\t\n])[\p{Cc}\p{Cf}]/gu;
const SPACES_RE = /[^\S\n]+/g;
const LINES_RE = /[^\S\n]*\n[^\S\n]*/g;
const BLANK_LINES_RE = /\n{3,}/g;
const ELLIPSIS = '…';

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - ELLIPSIS.length)}${ELLIPSIS}` : text);

/** una línea (nombres, títulos): todo espacio en blanco, saltos incluidos, a uno solo */
export const oneLine = (value: string | null | undefined, max: number): string | null => {
  const text = (value ?? '').replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim();
  return text ? clip(text, max) : null;
};

/** texto con párrafos (descripciones, respuestas): conserva saltos de línea, como mucho una línea en blanco seguida */
export const plainText = (value: string | null | undefined, max: number): string | null => {
  const text = (value ?? '').replace(/\r\n?/g, '\n').replace(CONTROL_RE, '').replace(SPACES_RE, ' ').replace(LINES_RE, '\n').replace(BLANK_LINES_RE, '\n\n').trim();
  return text ? clip(text, max) : null;
};

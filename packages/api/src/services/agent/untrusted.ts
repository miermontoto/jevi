// texto que cruza la frontera del agente sin ser de jevi (lo que escribió el titular, nombres de off y de alimentos
// propios, títulos de hevy, la respuesta del agente): sin caracteres de control ni de formato (anchura cero,
// dirección, etiquetas: esconden instrucciones), con los espacios plegados y recortado. el agente lo recibe como un
// campo json, nunca dentro del prompt
const CONTROL_RE = /(?![\t\n])[\p{Cc}\p{Cf}]/gu;
const SPACES_RE = /[^\S\n]+/g;
const LINES_RE = /[^\S\n]*\n[^\S\n]*/g;
const BLANK_LINES_RE = /\n{3,}/g;
const ELLIPSIS = '…';

// los puntos que un navegador lee como tal en un dominio y que NFKC no deja en «.», y uno entre corchetes, paréntesis
// o llaves («evil [.] com»)
const DOT_VARIANTS_RE = /[\u3002\uFF0E\uFF61\u2024\u2027\uFE52]/gu;
const WRAPPED_DOT_RE = /\s*[[({]\s*\.\s*[\])}]\s*/gu;
// un esquema, www., un punto entre una letra o cifra y una letra (evil.com, evil.ру, ñandú.es; también «e.g.»: falso
// positivo aceptado, no «2.5 kg») o una ipv4. sin \b: en js solo sabe de ascii, también con /u
const LINK_RE = /[a-z][a-z\d+.-]*:\/\/|www\.|[\p{L}\p{N}]\.\p{L}|\d{1,3}(?:\.\d{1,3}){3}/iu;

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

/** lleva un enlace o algo que se lee como un dominio, también disfrazado (anchura completa, otros puntos, «[.]»); a
 *  medias a propósito: no busca «dot» ni «punto» escritos, que en castellano dan demasiados falsos positivos */
export const hasLink = (value: string): boolean => LINK_RE.test(value.normalize('NFKC').replace(DOT_VARIANTS_RE, '.').replace(WRAPPED_DOT_RE, '.'));

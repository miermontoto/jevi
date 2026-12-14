// csv rfc 4180 (comillas, comillas dobladas, saltos de línea dentro de un campo, crlf) fila a fila, sin cargar todas
// las filas en memoria: el food_nutrient de sr legacy pasa de 600k
const QUOTE = '"';
const COMMA = ',';
const CR = '\r';
const LF = '\n';

export function forEachCsvRow(text: string, onRow: (cells: string[]) => void): void {
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    cells.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (cells.length > 1 || cells[0] !== '') onRow(cells);
    cells = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== QUOTE) cell += ch;
      else if (text[i + 1] === QUOTE) {
        cell += QUOTE;
        i += 1;
      } else quoted = false;
    } else if (ch === QUOTE) quoted = true;
    else if (ch === COMMA) endCell();
    else if (ch === LF) endRow();
    else if (ch !== CR) cell += ch;
  }
  if (cell !== '' || cells.length) endRow();
}

/** filas como objetos por la cabecera */
export function forEachCsvRecord(text: string, onRecord: (record: Record<string, string>) => void): void {
  let header: string[] | null = null;
  forEachCsvRow(text, (cells) => {
    if (!header) header = cells.map((name) => name.replace(/^﻿/, ''));
    else onRecord(Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ''])));
  });
}

export function readCsvRecords(text: string): Record<string, string>[] {
  const records: Record<string, string>[] = [];
  forEachCsvRecord(text, (record) => records.push(record));
  return records;
}

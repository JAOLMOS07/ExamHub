/** Percentil de las burbujas de la hoja que se toma como nivel de papel (la mayoría están vacías). */
export const PAPER_PERCENTILE = 0.9;

/** Oscuridad (0 = papel, 1 = negro) desde la que una burbuja cuenta como rellena. */
export const MARK_DARKNESS = 0.35;

/** Oscuridad por debajo de la cual una burbuja se considera vacía. */
export const FAINT_DARKNESS = 0.15;

/** Ventaja mínima de la marca sobre la segunda burbuja para no confundirlas. */
export const MARK_SEPARATION = 0.25;

/**
 * Si la burbuja más clara de la fila ya está así de oscura frente al
 * papel de la hoja, la fila está en sombra o rellena por completo.
 */
export const ROW_SHADOW_DARKNESS = 0.25;

/** Oscuridad de una fila pareja desde la que se toma como rellena por completo y no como sombra. */
export const FULL_ROW_DARKNESS = 0.5;

export type RowPick = number | null | "MULTI";

/**
 * Lectura de una fila: `pick` es el índice marcado, null si ninguna o
 * "MULTI" si hay más de una. `review` pide que el docente la confirme.
 */
export interface RowReading {
  pick: RowPick;
  review: boolean;
}

/** Nivel de papel de una hoja a partir de todas sus burbujas muestreadas (0 = negro, 255 = blanco). */
export function estimatePaperLevel(values: number[]): number {
  if (values.length === 0) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(PAPER_PERCENTILE * (sorted.length - 1))];
}

const darkness = (value: number, reference: number) =>
  Math.min(1, Math.max(0, (reference - value) / Math.max(reference, 1)));

/**
 * Decide qué burbuja de una fila está marcada a partir de su
 * intensidad media (0 = negro). Cada fila se compara con su burbuja más
 * clara para tolerar sombras, y con el papel de la hoja para detectar
 * filas oscuras por completo. Las filas dudosas (marca tenue, rastro de
 * otra marca, dos marcas parecidas o fila en sombra) salen con
 * `review` en vez de decidirse en silencio.
 */
export function readRow(values: number[], paperLevel: number): RowReading {
  if (values.length === 0) return { pick: null, review: false };
  const rowReference = Math.max(...values);
  const reading = readAgainst(values, rowReference);
  const rowDarkness = darkness(rowReference, paperLevel);
  if (rowDarkness < ROW_SHADOW_DARKNESS || reading.pick !== null) return reading;
  return { pick: rowDarkness >= FULL_ROW_DARKNESS ? "MULTI" : null, review: true };
}

/** Lee todas las filas muestreadas de una hoja contra el papel de esa misma hoja. */
export function readSheet(rows: number[][]): RowReading[] {
  const paperLevel = estimatePaperLevel(rows.flat());
  return rows.map((row) => readRow(row, paperLevel));
}

function readAgainst(values: number[], reference: number): RowReading {
  const ranked = values
    .map((v, idx) => ({ idx, d: darkness(v, reference) }))
    .sort((a, b) => b.d - a.d);
  const first = ranked[0];
  const second = ranked[1]?.d ?? 0;
  if (first.d < FAINT_DARKNESS) return { pick: null, review: false };
  if (first.d < MARK_DARKNESS) return { pick: first.idx, review: true };
  if (second < FAINT_DARKNESS) return { pick: first.idx, review: false };
  if (second >= MARK_DARKNESS && first.d - second < MARK_SEPARATION) return { pick: "MULTI", review: true };
  return { pick: first.idx, review: true };
}

export interface SquareCandidate {
  cx: number;
  cy: number;
  area: number;
}

export type Corner = "tl" | "tr" | "bl" | "br";

/**
 * Respaldo para ubicar las 4 fiduciales cuando la hoja no llena la
 * foto o está girada: toma los cuadrados sólidos más extremos en cada
 * diagonal y valida que formen un cuadrilátero con la proporción
 * esperada (ancho/alto entre centros de fiduciales) y tamaños parecidos.
 *
 * Devuelve null si la geometría no es creíble.
 */
export function pickCornerSquares(
  candidates: SquareCandidate[],
  expectedAspect: number,
  tolerance = 0.18
): Record<Corner, SquareCandidate> | null {
  // A baja resolución un cuadro relleno puede aparecer dos veces (borde
  // exterior e interior, mismo centro): se conserva el más grande.
  const merged: SquareCandidate[] = [];
  for (const c of [...candidates].sort((a, b) => b.area - a.area)) {
    if (!merged.some((m) => Math.hypot(m.cx - c.cx, m.cy - c.cy) < 4)) merged.push(c);
  }
  if (merged.length < 4) return null;
  const pick = (score: (c: SquareCandidate) => number) =>
    merged.reduce((best, c) => (score(c) > score(best) ? c : best));
  const corners = {
    tl: pick((c) => -(c.cx + c.cy)),
    br: pick((c) => c.cx + c.cy),
    tr: pick((c) => c.cx - c.cy),
    bl: pick((c) => c.cy - c.cx),
  };
  const list = Object.values(corners);
  if (new Set(list).size !== 4) return null;

  const areas = list.map((c) => c.area);
  if (Math.max(...areas) / Math.min(...areas) > 3) return null;

  const { tl, tr, bl, br } = corners;
  if (!(tr.cx > tl.cx && br.cx > bl.cx && bl.cy > tl.cy && br.cy > tr.cy)) return null;

  const dist = (a: SquareCandidate, b: SquareCandidate) => Math.hypot(a.cx - b.cx, a.cy - b.cy);
  const w = (dist(tl, tr) + dist(bl, br)) / 2;
  const h = (dist(tl, bl) + dist(tr, br)) / 2;
  if (h === 0 || Math.abs(w / h - expectedAspect) > tolerance * expectedAspect) return null;
  return corners;
}

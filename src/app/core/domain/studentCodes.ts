/**
 * Códigos de estudiante: el número que se rellena en burbujas en la
 * hoja de respuestas. Debe ser único dentro de la organización y el
 * año escolar; la calificación lo busca solo entre los estudiantes de
 * la evaluación.
 *
 * Los ceros a la izquierda no cuentan: el OMR lee "000123" para un
 * código "123" cuando la hoja tiene más casillas que dígitos.
 */
export interface CodedStudent {
  id: string;
  code: string;
  groupId: string | null;
  year: number;
}

export function normalizeStudentCode(code: string): string {
  const digits = code.replace(/\s+/g, "");
  return digits.replace(/^0+(?=.)/, "");
}

export function sameStudentCode(a: string, b: string): boolean {
  return normalizeStudentCode(a) === normalizeStudentCode(b);
}

/** Estudiante del mismo año que ya usa el código (sin contar `exceptId`). */
export function findCodeOwner<T extends CodedStudent>(
  students: T[],
  code: string,
  year: number,
  exceptId?: string
): T | undefined {
  return students.find(
    (s) => s.year === year && s.id !== exceptId && sameStudentCode(s.code, code)
  );
}

/**
 * `count` códigos consecutivos desde `start` que no choquen con
 * `taken` (se ignoran los ceros a la izquierda al comparar).
 */
export function freeStudentCodes(taken: Iterable<string>, start: number, count: number): string[] {
  const used = new Set([...taken].map(normalizeStudentCode));
  const out: string[] = [];
  for (let n = start; out.length < count; n++) {
    const code = String(n);
    if (!used.has(code)) out.push(code);
  }
  return out;
}

export type CodeMatch<T> =
  | { kind: "found"; student: T }
  | { kind: "missing" }
  | { kind: "ambiguous"; candidates: T[] };

/**
 * Busca el código leído en la hoja solo entre los estudiantes de la
 * evaluación: los de su listado personalizado y los de sus grupos.
 * Sin listado ni grupos se busca en el año de la evaluación. Si dos estudiantes comparten el código no se elige
 * ninguno: el docente decide.
 */
export function matchStudentByCode<T extends CodedStudent>(
  students: T[],
  code: string,
  scope: { rosterStudentIds?: string[]; groupIds?: string[]; year: number }
): CodeMatch<T> {
  const roster = scope.rosterStudentIds?.length ? new Set(scope.rosterStudentIds) : null;
  const groups = scope.groupIds?.length ? new Set(scope.groupIds) : null;
  const inScope = students.filter((s) => {
    if (!roster && !groups) return s.year === scope.year;
    return !!roster?.has(s.id) || (s.groupId !== null && !!groups?.has(s.groupId));
  });
  const candidates = inScope.filter((s) => sameStudentCode(s.code, code));
  if (candidates.length === 1) return { kind: "found", student: candidates[0] };
  if (candidates.length === 0) return { kind: "missing" };
  return { kind: "ambiguous", candidates };
}

export interface ImportPlan<R extends { code: string }> {
  /** Filas nuevas y filas que actualizan a un estudiante (por id). */
  rows: { row: R; existingId: string | null }[];
  /** Códigos que ya están repetidos en el año: no se tocan. */
  conflicts: string[];
}

/**
 * Decide qué hace la importación con cada fila: actualizar al
 * estudiante del mismo año con ese código, crearlo si no existe, u
 * omitirlo si el código ya está repetido (no se sabe a cuál tocar).
 */
export function planStudentImport<R extends { code: string }>(
  rows: R[],
  existing: CodedStudent[],
  year: number
): ImportPlan<R> {
  const byCode = new Map<string, CodedStudent[]>();
  for (const s of existing.filter((x) => x.year === year)) {
    const key = normalizeStudentCode(s.code);
    byCode.set(key, [...(byCode.get(key) ?? []), s]);
  }
  const plan: ImportPlan<R> = { rows: [], conflicts: [] };
  for (const row of rows) {
    const owners = byCode.get(normalizeStudentCode(row.code)) ?? [];
    if (owners.length > 1) plan.conflicts.push(row.code);
    else plan.rows.push({ row, existingId: owners[0]?.id ?? null });
  }
  return plan;
}

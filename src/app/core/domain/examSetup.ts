import { Assessment, IdentificationMode, KeyEntry } from "../models/assessment.model";
import { Document } from "../models/folder.model";

export type HeaderType = "text" | "image";
export type ExamLayout = "1col" | "2col";

export const MIN_FORMS = 1;
export const MAX_FORMS = 30;
export const MAX_SPARE_SHEETS = 50;
export const MIN_CODE_DIGITS = 1;
export const MAX_CODE_DIGITS = 10;
export const MAX_TEMPLATE_NAME = 60;

/**
 * Opciones de "Generar examen" que se repiten de un examen a otro.
 * La fecha no está: siempre es la del día.
 */
export interface ExamSetup {
  headerType: HeaderType;
  institution: string;
  title: string;
  place: string;
  subtitle: string;
  grade: string;
  layout: ExamLayout;
  questionSpacing: number;
  includeTeacherKey: boolean;
  simulacro: boolean;
  identification: IdentificationMode;
  codeDigits: number;
  spareSheets: number;
  groupIds: string[];
  maxScore: number;
  forms: number;
}

const TEXT_FIELDS = ["institution", "title", "place", "subtitle", "grade"] as const;
const IDENTIFICATION_MODES: IdentificationMode[] = ["personalized", "generic", "code"];

const clampInt = (value: unknown, min: number, max: number): number | undefined => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
};

/**
 * Solo los campos válidos de una configuración guardada, listos para
 * aplicar al formulario. Lo que falta (plantillas viejas) no se toca.
 */
export function normalizeSetup(source: Partial<ExamSetup> | null | undefined): Partial<ExamSetup> {
  if (!source) return {};
  const out: Partial<ExamSetup> = {};
  for (const field of TEXT_FIELDS) {
    if (typeof source[field] === "string") out[field] = source[field]!.trim();
  }
  if (source.headerType === "text" || source.headerType === "image") out.headerType = source.headerType;
  if (source.layout === "1col" || source.layout === "2col") out.layout = source.layout;
  if (typeof source.includeTeacherKey === "boolean") out.includeTeacherKey = source.includeTeacherKey;
  if (typeof source.simulacro === "boolean") out.simulacro = source.simulacro;
  if (source.identification && IDENTIFICATION_MODES.includes(source.identification)) {
    out.identification = source.identification;
  }
  if (Array.isArray(source.groupIds)) {
    out.groupIds = [...new Set(source.groupIds.filter((g) => typeof g === "string" && g))];
  }
  const forms = clampInt(source.forms, MIN_FORMS, MAX_FORMS);
  if (forms !== undefined) out.forms = forms;
  const spare = clampInt(source.spareSheets, 0, MAX_SPARE_SHEETS);
  if (spare !== undefined) out.spareSheets = spare;
  const digits = clampInt(source.codeDigits, MIN_CODE_DIGITS, MAX_CODE_DIGITS);
  if (digits !== undefined) out.codeDigits = digits;
  const spacing = Number(source.questionSpacing);
  if (Number.isFinite(spacing) && spacing >= 0) out.questionSpacing = spacing;
  const maxScore = Number(source.maxScore);
  if (Number.isFinite(maxScore) && maxScore > 0) out.maxScore = maxScore;
  return out;
}

/** Nombre sugerido al guardar una plantilla: "I.E. San José – 11°". */
export function suggestTemplateName(setup: Partial<ExamSetup>): string {
  const base = setup.institution?.trim() || setup.title?.trim() || "Mi plantilla";
  const grade = setup.grade?.trim();
  return (grade ? `${base} – ${grade}` : base).slice(0, MAX_TEMPLATE_NAME);
}

/**
 * Configuración de una evaluación ya guardada, para crear otra igual.
 * Las evaluaciones nuevas traen `setup`; las anteriores se reconstruyen
 * con lo que guardaron.
 */
export function setupFromAssessment(assessment: Assessment): Partial<ExamSetup> {
  if (assessment.setup) return normalizeSetup(assessment.setup);
  return normalizeSetup({
    title: assessment.title,
    grade: assessment.grade,
    subtitle: assessment.subject,
    simulacro: assessment.type === "simulacro",
    identification: assessment.identification,
    groupIds: assessment.groupIds,
    maxScore: assessment.maxScore,
    forms: assessment.forms.length,
    ...(assessment.sheet?.codeDigits ? { codeDigits: assessment.sheet.codeDigits } : {}),
  });
}

/**
 * Ítems de una evaluación en el orden en que salieron en la forma A,
 * para que la nueva selección se lea igual. Los que no estén en la
 * clave quedan al final.
 */
export function itemsInFormOrder(items: Document[], key: KeyEntry[]): Document[] {
  const position = new Map<string, number>();
  key.forEach((entry, i) => {
    if (entry.itemId && !position.has(entry.itemId)) position.set(entry.itemId, i);
  });
  const rank = (d: Document) => position.get(d.id) ?? Number.MAX_SAFE_INTEGER;
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i)
    .map((x) => x.item);
}

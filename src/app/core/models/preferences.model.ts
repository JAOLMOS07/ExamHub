import { SABER11_TESTS } from "../domain/taxonomy/saber11";

/**
 * Plantilla de examen — un perfil guardado con valores pre-cargados
 * para el formulario de "Generar Examen". El profe lo selecciona y
 * el header se llena automáticamente, evitando re-tipear cada vez.
 *
 * Típicamente un profe va a tener una plantilla "Colegio X – Grado Y"
 * que reutiliza en todos sus exámenes.
 */
export interface ExamTemplate {
  id: string;
  /** Nombre interno para identificarla en el selector. Ej: "I.E. San José – 11°". */
  name: string;
  /** Institución que aparece en el header del PDF. */
  institution?: string;
  /** Título del examen. Ej: "Simulacro de Matemáticas – Periodo 1". */
  title?: string;
  /** Lugar/dirección que aparece debajo del título. */
  place?: string;
  /** Subtítulo informativo (típicamente período / docente). */
  subtitle?: string;
  /** Grado que se imprime junto al nombre del estudiante. */
  grade?: string;
  /** Layout sugerido: 1col o 2col. */
  layout?: "1col" | "2col";
}

/**
 * Preferencias del usuario — vive en Firestore como un único
 * documento por usuario: `users/<uid>/preferences/profile`.
 *
 * Provee tres beneficios:
 *  1. Autocompletar consistente en los inputs de Materia y Grado
 *     (evita "Matemáticas" vs "Matematicas" vs "Mate").
 *  2. Plantillas de examen para no re-escribir el header.
 *  3. Base para futuras preferencias (idioma, layout default, etc.).
 */
export interface UserPreferences {
  /** Materias predefinidas. Aparecen como sugerencias en datalist. */
  subjects: string[];
  /** Grados predefinidos. */
  grades: string[];
  /** Plantillas de examen. */
  examTemplates: ExamTemplate[];
}

/** Preferencias por defecto cuando un usuario nuevo entra y aún no
 *  guardó nada: las áreas de Saber 11 y los grados de 6° a 11°. */
export const DEFAULT_PREFERENCES: UserPreferences = {
  subjects: SABER11_TESTS.map((t) => t.label),
  grades: ["6°", "7°", "8°", "9°", "10°", "11°"],
  examTemplates: [],
};

/** Listas por defecto de versiones anteriores, con términos de otro país. */
const LEGACY_DEFAULT_SUBJECTS = [
  "Matemática",
  "Lengua y Literatura",
  "Sociales",
  "Ciencias Naturales",
  "Física",
  "Química",
  "Biología",
  "Historia",
  "Geografía",
  "Inglés",
];
const LEGACY_DEFAULT_GRADES = [
  "1° básico",
  "2° básico",
  "3° básico",
  "4° básico",
  "5° básico",
  "6° básico",
  "7°",
  "8°",
  "9°",
  "10°",
  "11°",
];

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Cambia por las listas actuales las que el usuario nunca editó (siguen
 * idénticas a los valores por defecto anteriores). Las editadas se respetan.
 */
export function withCurrentDefaults(prefs: UserPreferences): UserPreferences {
  return {
    ...prefs,
    subjects: sameList(prefs.subjects, LEGACY_DEFAULT_SUBJECTS) ? DEFAULT_PREFERENCES.subjects : prefs.subjects,
    grades: sameList(prefs.grades, LEGACY_DEFAULT_GRADES) ? DEFAULT_PREFERENCES.grades : prefs.grades,
  };
}

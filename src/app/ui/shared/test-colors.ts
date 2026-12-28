/**
 * Color de cada prueba ICFES en toda la interfaz (chips del banco,
 * barras de los reportes). Mismo orden y tono siempre: el docente
 * aprende a reconocer la prueba por el color.
 *
 * Las clases CSS equivalentes son `.eh-test--<id>` (styles.css).
 */
export const TEST_COLOR: Record<string, { fg: string; bg: string; bar: string }> = {
  lectura_critica: { fg: "#6d28d9", bg: "#f5f3ff", bar: "#8b5cf6" },
  matematicas: { fg: "#1d4ed8", bg: "#eff6ff", bar: "#3b82f6" },
  sociales_ciudadanas: { fg: "#c2410c", bg: "#fff7ed", bar: "#f97316" },
  ciencias_naturales: { fg: "#047857", bg: "#ecfdf5", bar: "#10b981" },
  ingles: { fg: "#be123c", bg: "#fff1f2", bar: "#f43f5e" },
};

export function testBarColor(testId: string | undefined | null): string {
  return (testId && TEST_COLOR[testId]?.bar) || "#94a3b8";
}

/**
 * Color de cada nivel de desempeño (índice 0 = nivel 1 o Pre A1), igual
 * en la pantalla de resultados y en los PDF de informes.
 */
export const LEVEL_COLORS = ["#dc2626", "#f59e0b", "#2563eb", "#16a34a"];

const LEVEL_COLOR_NAMES = ["Rojo", "Ámbar", "Azul", "Verde"];

export function levelColor(index: number): string {
  return LEVEL_COLORS[index] ?? "#94a3b8";
}

/** Leyenda de colores para los informes ("Rojo: nivel 1 · …"). */
export function levelColorLegend(): string {
  return LEVEL_COLOR_NAMES.map((name, i) => `${name}: nivel ${i + 1}`).join(" · ");
}

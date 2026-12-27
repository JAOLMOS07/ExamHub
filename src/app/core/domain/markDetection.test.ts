import { estimatePaperLevel, readRow, readSheet, RowReading } from "./markDetection";
import { createRng } from "./rng";

const PAPER = 225;
const EMPTY = 215;
const PENCIL = 85;
const OPTIONS = 4;

/** Hoja sintética: una fila por respuesta (índice marcado o null), con ruido leve. */
function syntheticSheet(answers: (number | null)[], seed = 7): number[][] {
  const rng = createRng(seed);
  const noise = () => (rng() - 0.5) * 8;
  return answers.map((answer) =>
    Array.from({ length: OPTIONS }, (_, idx) => (idx === answer ? PENCIL : EMPTY) + noise())
  );
}

const ANSWERS = Array.from({ length: 40 }, (_, i) => (i % 7 === 6 ? null : i % OPTIONS));
const picks = (readings: RowReading[]) => readings.map((r) => r.pick);
const reviewed = (readings: RowReading[]) =>
  readings.map((r, i) => (r.review ? i : -1)).filter((i) => i >= 0);

describe("estimatePaperLevel", () => {
  it("toma el blanco de las burbujas vacías e ignora las marcas", () => {
    const level = estimatePaperLevel(syntheticSheet(ANSWERS).flat());
    expect(level).toBeGreaterThan(EMPTY - 5);
    expect(level).toBeLessThan(PAPER);
  });

  it("sin muestras asume papel blanco", () => {
    expect(estimatePaperLevel([])).toBe(255);
  });
});

describe("readSheet con hojas sintéticas", () => {
  it("lee una hoja limpia sin pedir revisión", () => {
    const readings = readSheet(syntheticSheet(ANSWERS));
    expect(picks(readings)).toEqual(ANSWERS);
    expect(reviewed(readings)).toEqual([]);
  });

  it("tolera una sombra fuerte sobre la mitad de la hoja", () => {
    const rows = syntheticSheet(ANSWERS).map((row, i) =>
      i >= 20 ? row.map((v) => v * 0.65) : row
    );
    const readings = readSheet(rows);
    expect(picks(readings)).toEqual(ANSWERS);
    expect(reviewed(readings)).toEqual(ANSWERS.flatMap((a, i) => (i >= 20 && a === null ? [i] : [])));
  });

  it("lee igual una foto oscura en toda la hoja", () => {
    const rows = syntheticSheet(ANSWERS).map((row) => row.map((v) => v * 0.6));
    const readings = readSheet(rows);
    expect(picks(readings)).toEqual(ANSWERS);
    expect(reviewed(readings)).toEqual([]);
  });

  it("marca para revisar solo las filas raras de una hoja normal", () => {
    const rows = syntheticSheet(ANSWERS);
    rows[3] = [EMPTY, EMPTY, EMPTY, 165];
    rows[8] = [175, PENCIL, EMPTY, EMPTY];
    rows[15] = [PENCIL, 92, EMPTY, EMPTY];
    const readings = readSheet(rows);
    expect(reviewed(readings)).toEqual([3, 8, 15]);
    expect(readings[3].pick).toBe(3);
    expect(readings[8].pick).toBe(1);
    expect(readings[15].pick).toBe("MULTI");
  });
});

describe("readRow", () => {
  it("elige la única burbuja rellena", () => {
    expect(readRow([230, 60, 225, 228], PAPER)).toEqual({ pick: 1, review: false });
  });

  it("deja vacía una fila sin marcas", () => {
    expect(readRow([230, 228, 225, 231], PAPER)).toEqual({ pick: null, review: false });
  });

  it("pide revisar una marca tenue de lápiz suave y la sugiere", () => {
    expect(readRow([EMPTY, 165, EMPTY, EMPTY], PAPER)).toEqual({ pick: 1, review: true });
  });

  it("pide revisar una marca borrada que quedó sola", () => {
    expect(readRow([EMPTY, EMPTY, 180, EMPTY], PAPER)).toEqual({ pick: 2, review: true });
  });

  it("elige la marca firme junto a una borrada, pero pide revisar", () => {
    expect(readRow([170, EMPTY, PENCIL, EMPTY], PAPER)).toEqual({ pick: 2, review: true });
  });

  it("detecta dos marcas parecidas como doble marca para revisar", () => {
    expect(readRow([70, 65, EMPTY, EMPTY], PAPER)).toEqual({ pick: "MULTI", review: true });
  });

  it("no confunde una fila rellena por completo con una vacía", () => {
    expect(readRow([80, 75, 82, 78], PAPER)).toEqual({ pick: "MULTI", review: true });
  });

  it("pide revisar una fila vacía en sombra profunda", () => {
    expect(readRow([140, 138, 142, 139], PAPER)).toEqual({ pick: null, review: true });
  });

  it("sugiere la marca cuando el borde de una sombra cruza la fila", () => {
    expect(readRow([EMPTY * 0.65, PENCIL * 0.65, EMPTY, EMPTY], PAPER)).toEqual({ pick: 1, review: true });
  });

  it("devuelve vacía una fila sin burbujas", () => {
    expect(readRow([], PAPER)).toEqual({ pick: null, review: false });
  });
});

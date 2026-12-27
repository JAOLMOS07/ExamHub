import { parseStudentsCsv } from "./studentsCsv";

describe("listado de estudiantes", () => {
  it("marca como repetido el mismo código con ceros a la izquierda", () => {
    const result = parseStudentsCsv("codigo;nombre\n123;Ana Pérez\n000123;Luis Gómez\n124;Sara Díaz");
    expect(result.rows.map((r) => r.code)).toEqual(["123", "124"]);
    expect(result.errors).toEqual(["Fila 3: el código 000123 está repetido."]);
  });
});

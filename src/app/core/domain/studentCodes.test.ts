import {
  CodedStudent,
  findCodeOwner,
  freeStudentCodes,
  matchStudentByCode,
  normalizeStudentCode,
  planStudentImport,
} from "./studentCodes";

const YEAR = 2026;
const student = (id: string, code: string, groupId: string | null, year = YEAR): CodedStudent => ({
  id,
  code,
  groupId,
  year,
});

describe("códigos de estudiante", () => {
  it("ignora ceros a la izquierda y espacios", () => {
    expect(normalizeStudentCode("000123")).toBe("123");
    expect(normalizeStudentCode(" 12 3 ")).toBe("123");
    expect(normalizeStudentCode("000")).toBe("0");
  });

  it("el código solo choca con estudiantes del mismo año", () => {
    const students = [student("a", "110001", "g1"), student("b", "0042", "g1", YEAR - 1)];
    expect(findCodeOwner(students, "110001", YEAR)?.id).toBe("a");
    expect(findCodeOwner(students, "110001", YEAR, "a")).toBeUndefined();
    expect(findCodeOwner(students, "42", YEAR)).toBeUndefined();
    expect(findCodeOwner(students, "42", YEAR - 1)?.id).toBe("b");
  });

  it("los códigos libres saltan los que ya existen", () => {
    expect(freeStudentCodes(["110001", "0110003"], 110001, 3)).toEqual(["110002", "110004", "110005"]);
    expect(freeStudentCodes([], 110001, 2)).toEqual(["110001", "110002"]);
  });
});

describe("calificación por código", () => {
  const students = [
    student("a", "110001", "g1"),
    student("b", "110001", "g2"),
    student("c", "110002", "g1"),
    student("d", "110002", "g1"),
    student("e", "110003", null, YEAR - 1),
  ];

  it("busca solo en los grupos de la evaluación", () => {
    const match = matchStudentByCode(students, "110001", { groupIds: ["g2"], year: YEAR });
    expect(match).toEqual({ kind: "found", student: students[1] });
  });

  it("no elige a nadie si el código está repetido dentro de la evaluación", () => {
    const match = matchStudentByCode(students, "0110002", { groupIds: ["g1"], year: YEAR });
    expect(match.kind).toBe("ambiguous");
    expect(match.kind === "ambiguous" && match.candidates.map((s) => s.id)).toEqual(["c", "d"]);
  });

  it("el listado personalizado incluye estudiantes fuera de los grupos", () => {
    const match = matchStudentByCode(students, "110001", {
      rosterStudentIds: ["a"],
      groupIds: ["g9"],
      year: YEAR,
    });
    expect(match).toEqual({ kind: "found", student: students[0] });
  });

  it("no toma estudiantes de otros grupos ni de otro año", () => {
    expect(matchStudentByCode(students, "110003", { groupIds: ["g1"], year: YEAR })).toEqual({
      kind: "missing",
    });
    expect(matchStudentByCode(students, "110003", { year: YEAR })).toEqual({ kind: "missing" });
    expect(matchStudentByCode(students, "110003", { year: YEAR - 1 }).kind).toBe("found");
  });
});

describe("importación de estudiantes", () => {
  it("actualiza por código del mismo año, crea los nuevos y omite los repetidos", () => {
    const existing = [
      student("a", "110001", "g1"),
      student("b", "110002", "g1"),
      student("c", "110002", "g2"),
      student("d", "110003", "g1", YEAR - 1),
    ];
    const plan = planStudentImport(
      [{ code: "0110001" }, { code: "110002" }, { code: "110003" }, { code: "110004" }],
      existing,
      YEAR
    );
    expect(plan.rows).toEqual([
      { row: { code: "0110001" }, existingId: "a" },
      { row: { code: "110003" }, existingId: null },
      { row: { code: "110004" }, existingId: null },
    ]);
    expect(plan.conflicts).toEqual(["110002"]);
  });
});

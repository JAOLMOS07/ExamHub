import { Assessment, KeyEntry } from "../models/assessment.model";
import { Document } from "../models/folder.model";
import { objectType } from "../models/objectType.enum";
import { QuestionKind } from "../models/questionKind.enum";
import {
  ExamSetup,
  MAX_CODE_DIGITS,
  MAX_FORMS,
  MAX_SPARE_SHEETS,
  MAX_TEMPLATE_NAME,
  itemsInFormOrder,
  normalizeSetup,
  setupFromAssessment,
  suggestTemplateName,
} from "./examSetup";

const fullSetup: ExamSetup = {
  headerType: "image",
  institution: "I.E. San José",
  title: "Simulacro 1",
  place: "Sede principal",
  subtitle: "Periodo 1",
  grade: "11°",
  layout: "1col",
  questionSpacing: 12,
  includeTeacherKey: false,
  simulacro: true,
  identification: "code",
  codeDigits: 8,
  spareSheets: 3,
  groupIds: ["g1", "g2"],
  maxScore: 5,
  forms: 4,
};

const assessment = (over: Partial<Assessment> = {}): Assessment => ({
  id: "a1",
  orgId: "o1",
  title: "Quiz de fracciones",
  type: "quiz",
  groupIds: ["g1"],
  totalQuestions: 10,
  letters: ["A", "B", "C", "D"],
  sheet: { version: 3, letterCount: 4, codeDigits: 0, totalPages: 1 },
  forms: [
    { id: "v1", label: "A", seed: 1, key: [] },
    { id: "v2", label: "B", seed: 2, key: [] },
  ],
  maxScore: 5,
  identification: "personalized",
  createdBy: "u1",
  createdAt: 0,
  ...over,
});

const question = (id: string) => new Document(id, `Pregunta ${id}`, objectType.QUESTION);
const keyFor = (ids: (string | null)[]): KeyEntry[] =>
  ids.map((itemId) => ({ itemId, kind: QuestionKind.MULTIPLE_CHOICE_SINGLE, letter: "A" }));

describe("normalizeSetup", () => {
  it("conserva una configuración completa", () => {
    expect(normalizeSetup(fullSetup)).toEqual(fullSetup);
  });

  it("no inventa campos que una plantilla vieja no tiene", () => {
    expect(normalizeSetup({ institution: " Colegio ", layout: "2col" })).toEqual({
      institution: "Colegio",
      layout: "2col",
    });
  });

  it("acota formas, reservas y dígitos a lo que se puede imprimir", () => {
    const out = normalizeSetup({ forms: 99, spareSheets: -4, codeDigits: 40 });
    expect(out.forms).toBe(MAX_FORMS);
    expect(out.spareSheets).toBe(0);
    expect(out.codeDigits).toBe(MAX_CODE_DIGITS);
    expect(normalizeSetup({ spareSheets: 500 }).spareSheets).toBe(MAX_SPARE_SHEETS);
  });

  it("descarta valores que no son válidos", () => {
    const out = normalizeSetup({
      layout: "3col" as any,
      identification: "otro" as any,
      maxScore: 0,
      forms: "x" as any,
      groupIds: ["g1", "", "g1"],
    });
    expect(out).toEqual({ groupIds: ["g1"] });
  });

  it("acepta null", () => {
    expect(normalizeSetup(null)).toEqual({});
  });
});

describe("suggestTemplateName", () => {
  it("usa institución y grado", () => {
    expect(suggestTemplateName({ institution: "I.E. San José", grade: "11°" })).toBe("I.E. San José – 11°");
  });

  it("cae al título o a un nombre genérico", () => {
    expect(suggestTemplateName({ title: "Simulacro" })).toBe("Simulacro");
    expect(suggestTemplateName({})).toBe("Mi plantilla");
  });

  it("no pasa del largo máximo", () => {
    expect(suggestTemplateName({ institution: "x".repeat(200) }).length).toBe(MAX_TEMPLATE_NAME);
  });
});

describe("setupFromAssessment", () => {
  it("usa la configuración guardada con la evaluación", () => {
    expect(setupFromAssessment(assessment({ setup: fullSetup }))).toEqual(fullSetup);
  });

  it("reconstruye lo posible en evaluaciones anteriores", () => {
    expect(
      setupFromAssessment(
        assessment({ type: "simulacro", grade: "10°", subject: "Matemáticas", identification: "code", sheet: { version: 3, letterCount: 4, codeDigits: 7, totalPages: 1 } })
      )
    ).toEqual({
      title: "Quiz de fracciones",
      grade: "10°",
      subtitle: "Matemáticas",
      simulacro: true,
      identification: "code",
      groupIds: ["g1"],
      maxScore: 5,
      forms: 2,
      codeDigits: 7,
    });
  });
});

describe("itemsInFormOrder", () => {
  it("ordena como la forma A y deja al final lo que no está en la clave", () => {
    const items = ["c", "x", "a", "b"].map(question);
    const ordered = itemsInFormOrder(items, keyFor(["a", "b", null, "c"]));
    expect(ordered.map((d) => d.id)).toEqual(["a", "b", "c", "x"]);
  });

  it("sin clave conserva el orden recibido", () => {
    const items = ["b", "a"].map(question);
    expect(itemsInFormOrder(items, []).map((d) => d.id)).toEqual(["b", "a"]);
  });
});

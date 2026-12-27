import {
  Component,
  Inject,
  output,
  ViewChild,
  ViewChildren,
  ElementRef,
  QueryList,
} from "@angular/core";
import { Option, Question } from "../../../core/models/question.model";
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogRef,
} from "@angular/material/dialog";
import { FormBuilder } from "@angular/forms";
import { ToastService } from "../../../core/services/toast.service";
import { Document, getQuestionKind } from "../../../core/models/folder.model";
import { objectType } from "../../../core/models/objectType.enum";
import {
  QUESTION_KIND_LABEL,
  QuestionKind,
} from "../../../core/models/questionKind.enum";
import { Difficulty, DIFFICULTY_LABEL } from "../../../core/models/difficulty.enum";
import {
  MathEditorDialogComponent,
  MathEditorDialogResult,
} from "../../shared/math/math-editor-dialog.component";
import { ImageUploadService } from "../../../core/services/imageUpload.service";
import { environment } from "../../../../environments/environment";
import { SABER11_TESTS, TestDef, getTest } from "../../../core/domain/taxonomy/saber11";
import { AiService, ItemReview } from "../../../core/services/ai.service";

@Component({
  selector: "app-create-question",
  templateUrl: "./create-question.component.html",
  styleUrl: "./create-question.component.css",
})
export class CreateQuestionDialogComponent {
  /** Para que el template pueda usar el enum. */
  QuestionKind = QuestionKind;
  KIND_LABEL = QUESTION_KIND_LABEL;
  /** Lista ordenada de tipos disponibles para el selector. */
  availableKinds: QuestionKind[] = [
    QuestionKind.MULTIPLE_CHOICE_SINGLE,
    QuestionKind.TRUE_FALSE,
    QuestionKind.OPEN,
    QuestionKind.NUMERIC,
  ];

  editMode = false;
  newQuestion!: Document;
  onPushNewQuestion = output<Question>();
  options: Option[] = [];

  /** Tipo seleccionado actualmente en el formulario. */
  selectedKind: QuestionKind = QuestionKind.MULTIPLE_CHOICE_SINGLE;

  /** Respuesta numérica (solo para kind = NUMERIC). */
  numericAnswer: number | null = null;
  /** Tolerancia ± numérica (default 0 = respuesta exacta). */
  numericTolerance: number = 0;

  /** Referencia al textarea del enunciado para insertar la fórmula en la posición del cursor. */
  @ViewChild("questionTextarea") questionTextarea?: ElementRef<HTMLTextAreaElement>;

  /** Referencias a los inputs de cada opción de respuesta múltiple,
   *  para poder insertar fórmulas LaTeX en la posición del cursor. */
  @ViewChildren("optionInput") optionInputs!: QueryList<
    ElementRef<HTMLInputElement>
  >;

  /** Para mostrar dónde insertar fórmula en cada input de opción. */
  activeOptionIndex: number | null = null;

  /** ID estable para la pregunta. Generado al abrir el diálogo para
   *  poder asociar imágenes subidas (que necesitan un id) ANTES de
   *  persistir la pregunta a Firestore. En modo edición se reutiliza. */
  questionId: string = crypto.randomUUID();

  /** Imagen actualmente asociada a la pregunta (si hay). */
  imageUrl: string | null = null;
  imagePath: string | null = null;

  /** Clasificación de la pregunta — opcional pero recomendado. */
  subject: string = "";
  grade: string = "";
  difficulty: Difficulty | null = null;

  /** Alineación ICFES (ver taxonomy/saber11.ts). */
  readonly tests: TestDef[] = SABER11_TESTS;
  test = "";
  competency = "";
  component = "";
  rationale = "";

  get selectedTest(): TestDef | undefined {
    return getTest(this.test);
  }

  onTestChange(testId: string): void {
    this.test = testId;
    if (!this.selectedTest?.competencies.some((c) => c.id === this.competency)) {
      this.competency = "";
    }
    if (!this.selectedTest?.components?.some((c) => c.id === this.component)) {
      this.component = "";
    }
  }

  // ----- Revisión con IA -----
  aiAvailable = false;
  isReviewing = false;
  aiReview: ItemReview | null = null;

  async reviewWithAi(): Promise<void> {
    if (!this.newQuestion.name?.trim()) {
      this.toast.warning("Escribe primero el enunciado.", "ExamHub", 3000);
      return;
    }
    this.isReviewing = true;
    try {
      this.aiReview = await this.ai.reviewItem({
        stem: this.newQuestion.name,
        kind: this.selectedKind,
        options: this.options.map((o) => ({ text: o.content, correct: o.correct })),
        test: this.test || undefined,
        competency: this.competency || undefined,
        grade: this.grade || undefined,
      });
    } catch (err: any) {
      this.toast.danger(this.ai.friendlyError(err), "ExamHub", 4500);
    } finally {
      this.isReviewing = false;
    }
  }

  applySuggestedAlignment(): void {
    const s = this.aiReview?.suggestedAlignment;
    if (!s?.test) return;
    this.onTestChange(s.test);
    if (s.competency) this.competency = s.competency;
  }

  /** Enum + labels expuestos al template. */
  Difficulty = Difficulty;
  DIFFICULTY_LABEL = DIFFICULTY_LABEL;
  difficultyOptions: Difficulty[] = [
    Difficulty.EASY,
    Difficulty.MEDIUM,
    Difficulty.HARD,
  ];

  /**
   * Sugerencias para autocompletar materia y grado. Se pueblan desde
   * fuera (HomeComponent las pasa por `data.subjectSuggestions` /
   * `data.gradeSuggestions`) con los valores únicos ya usados en el
   * banco. Permite que los profes mantengan consistencia
   * ("Matemáticas" vs "Matematicas" vs "Mate") sin imponerla.
   */
  subjectSuggestions: string[] = [];
  gradeSuggestions: string[] = [];

  /** Flag de "subiendo imagen" para deshabilitar el form mientras tanto. */
  uploadingImage = false;

  /**
   * Feature flag: si está apagado, todo el bloque de imágenes queda
   * oculto en el template y los handlers no hacen nada (defensa en
   * profundidad). Permite activar la feature en el futuro cambiando
   * solo `environment.features.enableImages = true`.
   */
  imagesEnabled = environment.features?.enableImages === true;

  constructor(
    private formBuilder: FormBuilder,
    private dialogRef: MatDialogRef<CreateQuestionDialogComponent>,
    private toast: ToastService,
    private mathDialog: MatDialog,
    private imageUpload: ImageUploadService,
    private ai: AiService,
    @Inject(MAT_DIALOG_DATA)
    public data: {
      question?: Document;
      subjectSuggestions?: string[];
      gradeSuggestions?: string[];
    }
  ) {
    this.resetNewQuestion();
  }

  /**
   * Abre el editor visual de ecuaciones. Al confirmar, inserta el
   * LaTeX devuelto entre delimitadores `$...$` (inline) o `$$...$$`
   * (bloque) en la posición del cursor del textarea del enunciado.
   */
  insertEquationInQuestion(): void {
    const ref = this.mathDialog.open(MathEditorDialogComponent, {
      data: { latex: "", displayMode: false },
      width: "640px",
    });
    ref.afterClosed().subscribe((result: MathEditorDialogResult | undefined) => {
      if (!result) return;
      const wrapped = result.displayMode
        ? `$$${result.latex}$$`
        : `$${result.latex}$`;
      this.insertAtCursor(wrapped);
    });
  }

  /**
   * Inserta el snippet en la posición del cursor del textarea del
   * enunciado, manteniendo el resto del texto intacto.
   */
  private insertAtCursor(snippet: string): void {
    const el = this.questionTextarea?.nativeElement;
    const current = this.newQuestion.name ?? "";
    if (!el) {
      this.newQuestion.name = current + snippet;
      return;
    }
    const result = this.insertAtElementCursor(el, current, snippet);
    this.newQuestion.name = result;
  }

  /**
   * Abre el editor visual de ecuaciones para insertar una fórmula en
   * una opción específica de respuesta múltiple.
   */
  insertEquationInOption(index: number): void {
    const ref = this.mathDialog.open(MathEditorDialogComponent, {
      data: { latex: "", displayMode: false },
      width: "640px",
    });
    ref.afterClosed().subscribe((result: MathEditorDialogResult | undefined) => {
      if (!result) return;
      // Para opciones siempre usamos formato inline ($...$); $$...$$
      // sería excesivo dentro de un input pequeño.
      const wrapped = `$${result.latex}$`;
      this.insertAtOptionCursor(index, wrapped);
    });
  }

  /**
   * Inserta el snippet en la posición del cursor del input de la
   * opción `index`, actualizando el model y reposicionando el cursor.
   */
  private insertAtOptionCursor(index: number, snippet: string): void {
    const el = this.optionInputs?.toArray()[index]?.nativeElement;
    const current = this.options[index]?.content ?? "";
    if (!el) {
      // Fallback: append al final si la ref aún no resolvió.
      if (this.options[index]) {
        this.options[index].content = current + snippet;
      }
      return;
    }
    const result = this.insertAtElementCursor(el, current, snippet);
    this.options[index].content = result;
  }

  /**
   * Helper genérico: dado un input/textarea, su contenido actual y un
   * snippet, devuelve el nuevo contenido con el snippet insertado en
   * la posición del cursor. También reposiciona el cursor visualmente
   * después del snippet.
   */
  private insertAtElementCursor(
    el: HTMLInputElement | HTMLTextAreaElement,
    current: string,
    snippet: string
  ): string {
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const next =
      current.substring(0, start) + snippet + current.substring(end);
    queueMicrotask(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
    return next;
  }

  ngOnInit() {
    // Sugerencias para autocompletar (independientes de modo edición).
    this.subjectSuggestions = this.data?.subjectSuggestions ?? [];
    this.gradeSuggestions = this.data?.gradeSuggestions ?? [];

    if (this.data?.question) {
      this.editMode = true;
      this.questionId = this.data.question.id;
      this.newQuestion.name = this.data.question.name;
      this.selectedKind = getQuestionKind(this.data.question);

      if (this.data.question.options) {
        this.options = this.data.question.options.map(
          (op) => new Option(op.id, op.content, op.correct)
        );
      }
      if (this.data.question.numericAnswer !== undefined) {
        this.numericAnswer = this.data.question.numericAnswer;
      }
      if (this.data.question.numericTolerance !== undefined) {
        this.numericTolerance = this.data.question.numericTolerance;
      }
      // Cargar imagen existente si la hay
      this.imageUrl = this.data.question.imageUrl ?? null;
      this.imagePath = this.data.question.imagePath ?? null;
      // Cargar clasificación
      this.subject = this.data.question.subject ?? "";
      this.grade = this.data.question.grade ?? "";
      this.difficulty = (this.data.question.difficulty as Difficulty) ?? null;
      this.test = this.data.question.test ?? "";
      this.competency = this.data.question.competency ?? "";
      this.component = this.data.question.component ?? "";
      this.rationale = this.data.question.rationale ?? "";
    }
    this.aiAvailable = this.ai.enabled;
    // Pregunta nueva de opción múltiple: 4 opciones listas, como en el ICFES.
    if (!this.editMode && this.selectedKind === QuestionKind.MULTIPLE_CHOICE_SINGLE && this.options.length === 0) {
      this.options = [0, 1, 2, 3].map(() => new Option("", "", false));
    }
  }

  /**
   * Handler del <input type="file">. Sube la imagen elegida a Firebase
   * Storage usando el ImageUploadService. Si ya había una imagen
   * previa para esta pregunta, la borra para no dejar huérfanos.
   */
  async onImageSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];

    // Validar antes de intentar subir
    const validation = this.imageUpload.validate(file);
    if (validation) {
      this.toast.warning(validation, "ExamHub", 3500);
      input.value = "";
      return;
    }

    this.uploadingImage = true;
    try {
      // Si había una imagen previa, eliminarla primero
      if (this.imagePath) {
        await this.imageUpload.delete(this.imagePath);
      }
      const { url, path } = await this.imageUpload.uploadForQuestion(
        file,
        this.questionId
      );
      this.imageUrl = url;
      this.imagePath = path;
      this.toast.success("Imagen subida con éxito", "ExamHub", 2000);
    } catch (e: any) {
      this.toast.danger(
        e?.message ?? "Error al subir la imagen.",
        "ExamHub",
        3500
      );
    } finally {
      this.uploadingImage = false;
      input.value = ""; // Permite re-elegir el mismo archivo si hace falta
    }
  }

  /**
   * Quita la imagen actual (la borra de Storage también).
   */
  async removeImage(): Promise<void> {
    if (!this.imagePath) {
      this.imageUrl = null;
      return;
    }
    this.uploadingImage = true;
    try {
      await this.imageUpload.delete(this.imagePath);
      this.imageUrl = null;
      this.imagePath = null;
    } catch (e: any) {
      this.toast.danger(
        e?.message ?? "Error al borrar la imagen.",
        "ExamHub",
        3500
      );
    } finally {
      this.uploadingImage = false;
    }
  }

  resetNewQuestion() {
    this.newQuestion = {
      id: "",
      name: "",
      type: objectType.QUESTION,
      options: [],
    };
  }

  /**
   * Cambio de tipo: reseteamos las estructuras de respuestas para
   * evitar mezclar campos de tipos distintos. La pregunta (texto) se
   * conserva.
   */
  onKindChange(kind: QuestionKind) {
    if (kind === this.selectedKind) return;
    this.selectedKind = kind;
    this.options = [];
    this.numericAnswer = null;
    this.numericTolerance = 0;

    if (kind === QuestionKind.MULTIPLE_CHOICE_SINGLE) {
      this.options = [0, 1, 2, 3].map(() => new Option("", "", false));
    }

    // Para V/F pre-cargamos las dos opciones fijas.
    if (kind === QuestionKind.TRUE_FALSE) {
      this.options = [
        new Option(crypto.randomUUID(), "Verdadero", false),
        new Option(crypto.randomUUID(), "Falso", false),
      ];
    }
  }

  addOption() {
    this.options.push(new Option("", "", false));
  }

  letter(i: number): string {
    return String.fromCharCode(65 + i);
  }

  /** Opción múltiple con única respuesta: marcar una desmarca las demás. */
  markCorrect(index: number): void {
    this.options.forEach((o, i) => (o.correct = i === index));
  }

  /** Lo que falta para poder guardar (se muestra en el pie). */
  get missingReason(): string | null {
    if (!this.newQuestion.name || this.newQuestion.name.trim().length < 10) {
      return "Escribe el enunciado (mínimo 10 caracteres).";
    }
    if (this.selectedKind === QuestionKind.MULTIPLE_CHOICE_SINGLE) {
      if (this.options.length < 2) return "Agrega al menos 2 opciones.";
      if (this.options.some((o) => !o.content.trim())) return "Completa todas las opciones.";
      if (!this.options.some((o) => o.correct)) return "Marca la opción correcta tocando su letra.";
    }
    if (this.selectedKind === QuestionKind.TRUE_FALSE && !this.options.some((o) => o.correct)) {
      return "Elige si la respuesta es Verdadero o Falso.";
    }
    if (this.selectedKind === QuestionKind.NUMERIC && (this.numericAnswer === null || isNaN(this.numericAnswer))) {
      return "Escribe la respuesta numérica esperada.";
    }
    return null;
  }

  removeOption(index: number) {
    this.options.splice(index, 1);
  }

  /** Solo válido en V/F: marca una opción como correcta y la otra no. */
  selectTrueFalse(correctIndex: number) {
    this.options.forEach((opt, i) => {
      opt.correct = i === correctIndex;
    });
  }

  /** Validación específica por tipo. Devuelve null si todo OK, o un mensaje de error. */
  private validate(): string | null {
    if (!this.newQuestion.name || this.newQuestion.name.trim().length < 10) {
      return "La pregunta debe tener al menos 10 caracteres.";
    }

    switch (this.selectedKind) {
      case QuestionKind.MULTIPLE_CHOICE_SINGLE: {
        if (this.options.length < 2) {
          return "Agregá al menos 2 opciones.";
        }
        const correctCount = this.options.filter((o) => o.correct).length;
        if (correctCount !== 1) {
          return "Marcá exactamente una opción como correcta.";
        }
        if (this.options.some((o) => !o.content.trim())) {
          return "Las opciones no pueden estar vacías.";
        }
        return null;
      }
      case QuestionKind.TRUE_FALSE: {
        const correctCount = this.options.filter((o) => o.correct).length;
        if (correctCount !== 1) {
          return "Elegí si la respuesta correcta es Verdadero o Falso.";
        }
        return null;
      }
      case QuestionKind.OPEN: {
        // Sin validaciones extra — es respuesta libre.
        return null;
      }
      case QuestionKind.NUMERIC: {
        if (this.numericAnswer === null || isNaN(this.numericAnswer)) {
          return "Ingresá la respuesta numérica esperada.";
        }
        if (this.numericTolerance < 0) {
          return "La tolerancia no puede ser negativa.";
        }
        return null;
      }
    }
  }

  addQuestion() {
    const error = this.validate();
    if (error) {
      this.toast.warning(error, "ExamHub", 3500);
      return;
    }

    const result: Document = {
      id: this.questionId,
      name: this.newQuestion.name,
      type: objectType.QUESTION,
      kind: this.selectedKind,
    };

    if (
      this.selectedKind === QuestionKind.MULTIPLE_CHOICE_SINGLE ||
      this.selectedKind === QuestionKind.TRUE_FALSE
    ) {
      result.options = this.options.map(
        (opt) =>
          new Option(opt.id || crypto.randomUUID(), opt.content, opt.correct)
      );
    }

    if (this.selectedKind === QuestionKind.NUMERIC) {
      result.numericAnswer = this.numericAnswer ?? 0;
      result.numericTolerance = this.numericTolerance ?? 0;
    }

    // Imagen (si se subió alguna)
    if (this.imageUrl && this.imagePath) {
      result.imageUrl = this.imageUrl;
      result.imagePath = this.imagePath;
    }

    // Clasificación (todos opcionales — los persistimos solo si tienen valor)
    if (this.subject.trim()) result.subject = this.subject.trim();
    if (this.grade.trim()) result.grade = this.grade.trim();
    if (this.difficulty) result.difficulty = this.difficulty;
    if (this.test) result.test = this.test;
    if (this.test && this.competency) result.competency = this.competency;
    if (this.test && this.component) result.component = this.component;
    if (this.rationale.trim()) result.rationale = this.rationale.trim();

    this.dialogRef.close(result);
    this.resetNewQuestion();
  }
}

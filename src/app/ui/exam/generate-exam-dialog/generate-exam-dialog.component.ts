import { Component, ElementRef, Inject, OnDestroy, OnInit, ViewChild } from "@angular/core";
import { FormBuilder, FormGroup, Validators } from "@angular/forms";
import { MAT_DIALOG_DATA, MatDialogRef } from "@angular/material/dialog";
import { Subscription } from "rxjs";
import { v4 as uuidv4 } from "uuid";
import { Question } from "../../../core/models/question.model";
import { PDFService } from "../../../core/services/pdfService.service";
import { QuestionService } from "../../../core/services/questionService.service";
import { Document, getQuestionKind } from "../../../core/models/folder.model";
import { objectType } from "../../../core/models/objectType.enum";
import { QuestionKind } from "../../../core/models/questionKind.enum";
import { ToastService } from "../../../core/services/toast.service";
import { textToPdfNode } from "../../shared/math/math-pdf.helper";
import { PreferencesService } from "../../../core/services/preferences.service";
import { ExamTemplate } from "../../../core/models/preferences.model";
import { GradingService } from "../../../core/services/grading.service";
import { TenantService } from "../../../core/services/tenant.service";
import { OrgService } from "../../../core/services/org.service";
import { FormDef, IdentificationMode } from "../../../core/models/assessment.model";
import { DEFAULT_ORG_SETTINGS, Group, Student } from "../../../core/models/org.model";
import { assignForms, copiesPerForm, RosterEntry } from "../../../core/domain/roster";
import { ALPHABET } from "../../../core/utils/alphabet.const";
import { randomSeed } from "../../../core/domain/rng";
import { BuiltForm, buildForm, formLabel, hasBubbles } from "../../../core/domain/formBuilder";
import { computeSheetLayout, questionsPerPage } from "../../../core/domain/answerSheetLayout";
import { SABER11_TESTS } from "../../../core/domain/taxonomy/saber11";
import { getTest } from "../../../core/domain/taxonomy/saber11";
import { MODULES } from "../../routes.constants";
import {
  ExamSetup,
  MAX_CODE_DIGITS,
  MAX_FORMS,
  MAX_SPARE_SHEETS,
  MAX_TEMPLATE_NAME,
  MIN_CODE_DIGITS,
  MIN_FORMS,
  normalizeSetup,
  suggestTemplateName,
} from "../../../core/domain/examSetup";
import { MAX_IMAGE_DATA_URL_CHARS, shrinkImageFile } from "../../../core/utils/imageResize.util";
import { SheetRequest, SheetsContext, buildSheetsContent, deliveryListContent, sheetsDocument } from "./answer-sheet.pdf";
import {
  LINE_HEIGHT,
  PackBlock,
  estimateTextHeight,
  packColumns,
} from "../../../core/domain/columnPacking";

/** Formas por defecto: dos ya evitan que compañeros vecinos copien. */
const DEFAULT_FORMS = 2;
const DEFAULT_QUESTION_SPACING = 10;
const DEFAULT_SPARE_SHEETS = 2;
const DEFAULT_CODE_DIGITS = 6;

interface PdfFile {
  def: any;
  name: string;
}

/** Evaluación recién guardada, para confirmar y volver a descargar. */
interface SavedAssessment {
  id: string;
  title: string;
  message: string;
  files: PdfFile[];
}

@Component({
  selector: "app-generate-exam-dialog",
  templateUrl: "./generate-exam-dialog.component.html",
  styleUrls: ["./generate-exam-dialog.component.css"],
})
export class GenerateExamDialogComponent implements OnInit, OnDestroy {
  readonly minForms = MIN_FORMS;
  readonly maxForms = MAX_FORMS;
  readonly maxSpareSheets = MAX_SPARE_SHEETS;
  readonly minCodeDigits = MIN_CODE_DIGITS;
  readonly maxCodeDigits = MAX_CODE_DIGITS;
  examConfigForm!: FormGroup;
  logoBase64: string | ArrayBuffer | null = null;
  exam: Document[] = [];
  amount: number = DEFAULT_FORMS;
  amountQuestions: number = 1;
  saved: SavedAssessment | null = null;

  /** Plantillas guardadas en preferencias del usuario. */
  templates: ExamTemplate[] = [];
  /** Plantilla actualmente seleccionada (id) o null si ninguna. */
  selectedTemplateId: string | null = null;
  /** Plantilla que se aplica sola al abrir el diálogo. */
  defaultTemplateId: string | null = null;
  /** Formulario abierto para guardar la configuración como plantilla nueva. */
  newTemplate: { name: string; makeDefault: boolean } | null = null;
  isSavingTemplate = false;
  /** Aviso cuando la configuración viene de otra evaluación. */
  copiedFrom: string | null = null;
  /** Texto que describe la imagen cargada (archivo o plantilla). */
  imageLabel: string | null = null;
  @ViewChild("imageInput") imageInput?: ElementRef<HTMLInputElement>;
  private initialSetupResolved = false;
  private groupsLoaded = false;
  private orgName = "";

  /** Grupos del año (para asociar la evaluación y filtrar reportes). */
  groups: Group[] = [];
  /** Estudiantes activos del año (hojas personalizadas). */
  students: Student[] = [];
  readonly identificationOptions: { id: IdentificationMode; title: string; text: string; icon: string }[] = [
    {
      id: "personalized",
      title: "Hoja con el nombre de cada estudiante",
      text: "Recomendado. Cada estudiante recibe su hoja impresa con su nombre y su forma; el QR lo identifica solo.",
      icon: "badge",
    },
    {
      id: "generic",
      title: "Hojas en blanco",
      text: "Sin listado de estudiantes. Al calificar eliges al estudiante o escribes su nombre.",
      icon: "description",
    },
    {
      id: "code",
      title: "Código en burbujas",
      text: "Avanzado. El estudiante rellena su código; útil si no puedes repartir hojas por nombre.",
      icon: "pin",
    },
  ];
  isGenerating = false;
  private subs: Subscription[] = [];

  constructor(
    private formBuilder: FormBuilder,
    private dialogRef: MatDialogRef<GenerateExamDialogComponent>,
    private pdfService: PDFService,
    private questionService: QuestionService,
    private toast: ToastService,
    private preferencesService: PreferencesService,
    private gradingService: GradingService,
    private tenant: TenantService,
    private orgService: OrgService,
    @Inject(MAT_DIALOG_DATA) public data: { exam: Question[] }
  ) {
    this.questionService.getQuestions().subscribe((questions) => {
      this.exam = questions;
      this.amountQuestions = this.questionCount;
    });
  }

  ngOnInit() {
    this.examConfigForm = this.formBuilder.group({
      headerType: ["text", Validators.required],
      institution: ["", [Validators.maxLength(70)]],
      title: ["", [Validators.required, Validators.maxLength(70)]],
      place: ["", [Validators.maxLength(70)]],
      subtitle: ["", [Validators.maxLength(70)]],
      /** Fecha impresa en el cuadernillo (YYYY-MM-DD). Vacía = línea en blanco. */
      date: [toIsoDate(new Date())],
      grade: [""],
      /** 1 o 2 columnas; el reparto en 2 columnas es automático. */
      layout: ["2col", Validators.required],
      questionSpacing: [DEFAULT_QUESTION_SPACING],
      /** Hoja con la clave del docente al final de cada cuadernillo. */
      includeTeacherKey: [true],
      /** Simulacro: agrupa por prueba ICFES y reporta puntaje global. */
      simulacro: [this.testsInExam.length > 0],
      identification: ["personalized" as IdentificationMode],
      codeDigits: [DEFAULT_ORG_SETTINGS.studentCodeDigits],
      /** Hojas en blanco de reserva por forma (estudiantes nuevos, hojas dañadas). */
      spareSheets: [DEFAULT_SPARE_SHEETS],
      groupIds: [[] as string[]],
      maxScore: [DEFAULT_ORG_SETTINGS.maxScore],
    });

    const pending = this.questionService.takePendingSetup();
    if (pending) {
      this.initialSetupResolved = true;
      this.applySetup(pending);
      this.copiedFrom = pending.title || "la evaluación anterior";
    }

    const year = new Date().getFullYear();
    this.subs.push(
      this.tenant.org$.subscribe((org) => {
        this.orgName = org && org.kind !== "personal" ? org.name : "";
        if (this.orgName && !this.examConfigForm.value.institution) {
          this.examConfigForm.patchValue({ institution: this.orgName });
        }
        // Una plantilla o una evaluación copiada ya trae sus valores.
        if (!org?.settings || this.initialSetupResolved) return;
        this.examConfigForm.patchValue({
          codeDigits: org.settings.studentCodeDigits,
          maxScore: org.settings.maxScore,
        });
      }),
      this.orgService.groups$().subscribe((g) => {
        this.groups = g.filter((x) => x.year === year);
        this.groupsLoaded = true;
        this.ensureIdentificationPossible();
      }),
      this.orgService
        .students$()
        .subscribe((st) => (this.students = st.filter((x) => x.active && x.year === year))),
      this.preferencesService.preferences$.subscribe((p) => {
        this.templates = p.examTemplates ?? [];
        this.defaultTemplateId = p.defaultTemplateId ?? null;
        const ready = this.templates.some((t) => t.id === this.defaultTemplateId);
        if (!this.initialSetupResolved && ready && this.examConfigForm.pristine) {
          this.initialSetupResolved = true;
          this.applyTemplate(this.defaultTemplateId, false);
        }
      })
    );
  }

  /** Sin grupos no hay hojas con nombre posibles. */
  private ensureIdentificationPossible(): void {
    if (this.groupsLoaded && this.groups.length === 0 && this.examConfigForm.value.identification === "personalized") {
      this.examConfigForm.patchValue({ identification: "generic" });
    }
  }

  get selectedTemplate(): ExamTemplate | null {
    return this.templates.find((t) => t.id === this.selectedTemplateId) ?? null;
  }

  /**
   * Aplica una plantilla al formulario: encabezado, cuadernillo y forma
   * de aplicar. El docente puede después editar lo que sea antes de
   * generar.
   */
  applyTemplate(templateId: string | null, announce = true): void {
    this.selectedTemplateId = templateId;
    this.newTemplate = null;
    if (!templateId) return;
    const t = this.templates.find((x) => x.id === templateId);
    if (!t) return;
    this.initialSetupResolved = true;
    this.applySetup(t);
    this.copiedFrom = null;
    void this.loadTemplateImage(t);
    if (announce) this.toast.success(`Plantilla "${t.name}" aplicada.`, "ExamHub", 2000);
  }

  private applySetup(source: Partial<ExamSetup>): void {
    const { forms, ...fields } = normalizeSetup(source);
    this.examConfigForm.patchValue({
      ...fields,
      institution: fields.institution || this.orgName || this.examConfigForm.value.institution,
    });
    if (forms !== undefined) this.amount = forms;
    this.ensureIdentificationPossible();
  }

  private async loadTemplateImage(t: ExamTemplate): Promise<void> {
    this.setImage(null);
    if (!t.hasImage) return;
    try {
      const image = await this.preferencesService.getTemplateImage(t.id);
      if (image && this.selectedTemplateId === t.id) this.setImage(image, "Imagen guardada en la plantilla");
    } catch (err) {
      console.error("No se pudo cargar la imagen de la plantilla:", err);
      this.toast.warning("No pudimos cargar la imagen de la plantilla. Puedes subirla de nuevo.", "ExamHub", 4000);
    }
  }

  private setImage(dataUrl: string | null, label: string | null = null): void {
    this.logoBase64 = dataUrl;
    this.imageLabel = dataUrl ? label : null;
    if (!dataUrl && this.imageInput) this.imageInput.nativeElement.value = "";
  }

  removeImage(): void {
    this.setImage(null);
  }

  /** Lo que se guarda en una plantilla o con la evaluación. */
  get currentSetup(): ExamSetup {
    const v = this.examConfigForm.value;
    const text = (x: unknown) => String(x ?? "").trim();
    const spacing = Number(v.questionSpacing);
    return {
      headerType: v.headerType === "image" ? "image" : "text",
      institution: text(v.institution),
      title: text(v.title),
      place: text(v.place),
      subtitle: text(v.subtitle),
      grade: text(v.grade),
      layout: v.layout === "1col" ? "1col" : "2col",
      questionSpacing: Number.isFinite(spacing) && spacing >= 0 ? spacing : DEFAULT_QUESTION_SPACING,
      includeTeacherKey: !!v.includeTeacherKey,
      simulacro: !!v.simulacro,
      identification: this.identification,
      codeDigits: this.codeDigits,
      spareSheets: this.spareCount,
      groupIds: this.selectedGroupIds,
      maxScore: Number(v.maxScore) || DEFAULT_ORG_SETTINGS.maxScore,
      forms: this.versions,
    };
  }

  private get codeDigits(): number {
    const n = Math.floor(Number(this.examConfigForm.value.codeDigits) || DEFAULT_CODE_DIGITS);
    return Math.min(MAX_CODE_DIGITS, Math.max(MIN_CODE_DIGITS, n));
  }

  startNewTemplate(): void {
    this.newTemplate = {
      name: suggestTemplateName(this.currentSetup),
      makeDefault: this.templates.length === 0,
    };
  }

  cancelNewTemplate(): void {
    this.newTemplate = null;
  }

  async saveNewTemplate(): Promise<void> {
    if (!this.newTemplate) return;
    const name = this.newTemplate.name.trim().slice(0, MAX_TEMPLATE_NAME);
    if (!name) {
      this.toast.warning("Ponle un nombre a la plantilla.", "ExamHub", 2500);
      return;
    }
    await this.storeTemplate(uuidv4(), name, this.newTemplate.makeDefault);
  }

  /** Guarda en la plantilla elegida lo que hay ahora en el formulario. */
  async updateSelectedTemplate(): Promise<void> {
    const t = this.selectedTemplate;
    if (t) await this.storeTemplate(t.id, t.name, null);
  }

  /** `makeDefault` null = deja la predeterminada como estaba. */
  private async storeTemplate(id: string, name: string, makeDefault: boolean | null): Promise<void> {
    if (this.isSavingTemplate) return;
    this.isSavingTemplate = true;
    try {
      const image = typeof this.logoBase64 === "string" ? this.logoBase64 : null;
      const storable = !!image && image.length <= MAX_IMAGE_DATA_URL_CHARS;
      const previous = this.templates.find((t) => t.id === id);
      if (storable) {
        await this.preferencesService.saveTemplateImage(id, image!);
      } else if (previous?.hasImage) {
        await this.preferencesService.removeTemplateImage(id);
      }
      await this.preferencesService.upsertTemplate({ id, name, ...this.currentSetup, hasImage: storable });
      if (makeDefault) await this.preferencesService.setDefaultTemplate(id);
      this.selectedTemplateId = id;
      this.newTemplate = null;
      if (image && !storable) {
        this.toast.warning(`Plantilla "${name}" guardada sin la imagen: es demasiado pesada.`, "ExamHub", 4500);
      } else {
        this.toast.success(`Plantilla "${name}" guardada.`, "ExamHub", 2000);
      }
    } catch (err) {
      console.error("No se pudo guardar la plantilla:", err);
      this.toast.danger("No pudimos guardar la plantilla. Revisa tu conexión y reintenta.", "ExamHub", 4500);
    } finally {
      this.isSavingTemplate = false;
    }
  }

  get selectedIsDefault(): boolean {
    return !!this.selectedTemplateId && this.selectedTemplateId === this.defaultTemplateId;
  }

  async toggleDefault(checked: boolean): Promise<void> {
    try {
      await this.preferencesService.setDefaultTemplate(checked ? this.selectedTemplateId : null);
    } catch (err) {
      console.error("No se pudo cambiar la plantilla predeterminada:", err);
      this.toast.danger("No pudimos guardar el cambio. Revisa tu conexión.", "ExamHub", 3500);
    }
  }

  ngOnDestroy(): void {
    this.subs.forEach((x) => x.unsubscribe());
  }

  toggleGroup(groupId: string, checked: boolean): void {
    const current: string[] = this.examConfigForm.value.groupIds ?? [];
    const next = checked ? [...new Set([...current, groupId])] : current.filter((g) => g !== groupId);
    this.examConfigForm.patchValue({ groupIds: next });
  }

  /** ¿Cuántas preguntas caben por hoja de respuestas con la configuración actual? */
  get sheetCapacity(): number {
    const letters = this.letterCountFor(this.exam);
    const digits = this.examConfigForm?.value?.identification === "code" ? Number(this.examConfigForm.value.codeDigits) || 0 : 0;
    return questionsPerPage(letters, digits, 3);
  }

  get questionCount(): number {
    return this.exam.filter((d) => d.type === objectType.QUESTION).length;
  }

  get passageCount(): number {
    return this.exam.filter((d) => d.type === objectType.PASSAGE).length;
  }

  /** Pruebas ICFES presentes en la selección (para el resumen). */
  get testsInExam(): string[] {
    const present = new Set(this.exam.map((d) => d.test).filter(Boolean));
    return SABER11_TESTS.filter((t) => present.has(t.id)).map((t) => t.shortLabel);
  }

  get identification(): IdentificationMode {
    return this.examConfigForm?.value?.identification ?? "generic";
  }

  /** Grupos elegidos que existen este año (una plantilla puede traer otros). */
  get selectedGroupIds(): string[] {
    const chosen: string[] = this.examConfigForm?.value?.groupIds ?? [];
    const known = new Set(this.groups.map((g) => g.id));
    return chosen.filter((id) => known.has(id));
  }

  studentsIn(groupId: string): number {
    return this.students.filter((s) => s.groupId === groupId).length;
  }

  /** Estudiantes que recibirán hoja personalizada. */
  get rosterStudents(): Student[] {
    const groups = new Set(this.selectedGroupIds);
    return this.students.filter((s) => s.groupId && groups.has(s.groupId));
  }

  get versions(): number {
    return Math.max(MIN_FORMS, Math.min(MAX_FORMS, Math.floor(Number(this.amount) || MIN_FORMS)));
  }

  /** Lo que se va a generar, en palabras (pie del diálogo). */
  get outputSummary(): string {
    const forms = this.versions === 1 ? "1 cuadernillo" : `${this.versions} cuadernillos (formas ${ALPHABET.slice(0, this.versions).join(", ")})`;
    if (this.identification === "personalized") {
      const spare = this.spareCount * this.versions;
      return `${forms} + ${this.rosterStudents.length} hojas con nombre${spare ? ` + ${spare} de reserva` : ""}`;
    }
    return `${forms}, cada uno con su hoja de respuestas`;
  }

  get spareCount(): number {
    return Math.max(0, Math.min(MAX_SPARE_SHEETS, Math.floor(Number(this.examConfigForm?.value?.spareSheets) || 0)));
  }

  /** Orden de los grupos elegidos (como en la pantalla). */
  private get groupOrder(): string[] {
    return this.groups.filter((g) => this.selectedGroupIds.includes(g.id)).map((g) => g.id);
  }

  /**
   * Cuántos cuadernillos imprimir de cada forma (estudiantes + reservas),
   * con la misma asignación que se usará al generar.
   */
  get printPlan(): { label: string; count: number }[] {
    if (this.identification !== "personalized" || this.rosterStudents.length === 0) return [];
    const ids = Array.from({ length: this.versions }, (_, i) => `v${i + 1}`);
    const roster = assignForms(this.rosterStudents, this.groupOrder, ids);
    const copies = copiesPerForm(roster, ids, this.spareCount);
    return ids.map((id, i) => ({ label: formLabel(i + 1), count: copies[id] }));
  }

  /** Motivo por el que no se puede generar todavía (null = todo bien). */
  get blockingReason(): string | null {
    if (this.questionCount === 0) return "El examen no tiene preguntas.";
    if (this.examConfigForm.value.headerType === "text" && !this.examConfigForm.value.title?.trim()) {
      return "Escribe el título del examen.";
    }
    if (this.identification === "personalized") {
      if (this.selectedGroupIds.length === 0) return "Elige los grupos que presentan el examen.";
      if (this.rosterStudents.length === 0) return "Los grupos elegidos no tienen estudiantes cargados.";
    }
    return null;
  }

  setIdentification(mode: IdentificationMode): void {
    this.examConfigForm.patchValue({ identification: mode });
  }

  /** Preguntas seleccionadas sin alinear a prueba ICFES (aviso en simulacros). */
  get unalignedCount(): number {
    return this.exam.filter((d) => d.type === objectType.QUESTION && !d.test).length;
  }

  /** Ítems de IA aún no revisados por un docente. */
  get unreviewedAiCount(): number {
    return this.exam.filter((d) => d.source === "ai" && d.reviewed === false).length;
  }

  cancel(): void {
    this.dialogRef.close();
  }

  async generate() {
    const reason = this.blockingReason;
    if (reason) {
      this.toast.warning(reason, "ExamHub", 3500);
      return;
    }
    await this.generatePDF(this.examConfigForm.value, this.amount, true);
  }

  get savedRoute(): string | null {
    return this.saved ? MODULES.GRADE.EXAM(this.saved.id) : null;
  }

  async downloadAgain(): Promise<void> {
    if (!this.saved || this.isGenerating) return;
    this.isGenerating = true;
    try {
      await this.deliver(this.saved.files, this.saved.title);
    } catch (err) {
      console.error("Error descargando el examen:", err);
      this.toast.danger("No pudimos descargar el examen.", "ExamHub", 4000);
    } finally {
      this.isGenerating = false;
    }
  }

  private async deliver(files: PdfFile[], title: string): Promise<void> {
    if (files.length === 1) {
      this.pdfService.open(files[0].def);
    } else {
      await this.pdfService.downloadZip(files, title.replace(/[/\\?%*:|"<>]/g, "-"));
    }
  }

  /** Vista previa: forma A con su hoja (no guarda nada). */
  async preview() {
    if (this.questionCount === 0) {
      this.toast.warning("El examen no tiene preguntas.", "ExamHub", 3000);
      return;
    }
    await this.generatePDF(this.examConfigForm.value, 1, false);
  }
  getBase64ImageFromURL(url: any) {
    return new Promise((resolve, reject) => {
      var img = new Image();
      img.setAttribute("crossOrigin", "anonymous");

      img.onload = () => {
        var canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;

        var ctx = canvas.getContext("2d");
        ctx!.drawImage(img, 0, 0);

        var dataURL = canvas.toDataURL("image/png");

        resolve(dataURL);
      };

      img.onerror = (error) => {
        reject(error);
      };

      img.src = url;
    });
  }

  async onFileChange(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const image = await shrinkImageFile(file);
      if (image) {
        this.setImage(image, file.name);
        return;
      }
      this.toast.warning("La imagen es muy pesada; elige una más liviana (menos de 1 MB).", "ExamHub", 4500);
    } catch (err) {
      console.error("No se pudo leer la imagen:", err);
      this.toast.danger("No pudimos leer esa imagen. Prueba con PNG o JPG.", "ExamHub", 4000);
    }
    this.setImage(null);
  }

  /**
   * Genera las formas, guarda la evaluación (si `persist`) y produce
   * los PDF. La evaluación se guarda ANTES de entregar los PDF: así
   * ningún QR impreso apunta a una evaluación inexistente.
   *
   * Devuelve false si no se pudo completar.
   */
  async generatePDF(config: any, amount: number, persist: boolean): Promise<boolean> {
    if (this.isGenerating) return false;
    const questions = this.exam.filter((d) => d.type === objectType.QUESTION);
    if (questions.length === 0) {
      this.toast.warning("El examen no tiene preguntas.", "ExamHub", 3000);
      return false;
    }
    this.isGenerating = true;
    try {
      const orgId = await this.tenant.requireOrgId();
      const assessmentId = uuidv4();
      const versions = Math.max(MIN_FORMS, Math.min(MAX_FORMS, Math.floor(Number(amount) || MIN_FORMS)));
      const letterCount = this.letterCountFor(this.exam);
      const mode: IdentificationMode = config.identification ?? "generic";
      const codeDigits = mode === "code" ? this.codeDigits : 0;
      const title = (config.title || "Evaluación").trim();
      const header = await this.buildHeader(config);

      const built: { form: BuiltForm; def: FormDef }[] = [];
      for (let i = 0; i < versions; i++) {
        const seed = randomSeed();
        const form = buildForm(this.exam, {
          seed,
          maxQuestions: this.amountQuestions,
          groupByTest: !!config.simulacro,
        });
        built.push({
          form,
          def: { id: `v${i + 1}`, label: formLabel(i + 1), seed, key: form.key },
        });
      }
      const forms = built.map((b) => b.def);
      const sheetCtx: SheetsContext = {
        orgId,
        assessmentId,
        title,
        forms,
        letterCount,
        codeDigits,
        geometry: 3,
        balanced: true,
      };
      const totalPages = Math.max(
        ...built.map(
          ({ form }) =>
            computeSheetLayout({
              questionLetters: form.questions.map((q) => this.lettersFor(q)),
              letterCount,
              codeDigits,
              balanced: true,
              geometry: 3,
            }).pages.length
        )
      );

      // Listado con la forma de cada estudiante (hojas personalizadas).
      const groupOrder = this.groupOrder;
      const roster: RosterEntry[] =
        mode === "personalized"
          ? assignForms(this.rosterStudents, groupOrder, forms.map((f) => f.id))
          : [];
      if (persist && mode === "personalized" && roster.length === 0) {
        this.toast.warning("Los grupos elegidos no tienen estudiantes cargados.", "ExamHub", 4000);
        return false;
      }

      if (persist) {
        try {
          await this.gradingService.saveAssessment(
            {
              id: assessmentId,
              title,
              type: config.simulacro ? "simulacro" : "quiz",
              taxonomyId: "saber11",
              groupIds: this.selectedGroupIds,
              totalQuestions: Math.max(...forms.map((f) => f.key.length)),
              letters: ALPHABET.slice(0, letterCount),
              sheet: { version: 3, letterCount, codeDigits, totalPages, balanced: true },
              forms,
              maxScore: Number(config.maxScore) || DEFAULT_ORG_SETTINGS.maxScore,
              identification: mode,
              ...(roster.length ? { roster } : {}),
              ...(config.subtitle ? { subject: config.subtitle } : {}),
              ...(config.grade ? { grade: config.grade } : {}),
              setup: this.currentSetup,
            },
            questions
          );
        } catch (err) {
          console.error("No se pudo guardar la evaluación:", err);
          this.toast.danger(
            "No pudimos guardar la evaluación para calificarla. Revisa tu conexión y reintenta.",
            "ExamHub",
            5000
          );
          return false;
        }
      }

      const groupName = (id: string | null) => this.groups.find((g) => g.id === id)?.name;
      const dateText = config.date ? formatDate(config.date) : "_________";
      const files: PdfFile[] = [];

      for (const { form, def } of built) {
        // Hoja del estudiante dentro del cuadernillo: solo en hojas
        // genéricas o con código. En la vista previa con hojas
        // personalizadas se muestra la del primer estudiante de la forma.
        const sample = roster.find((r) => r.formId === def.id);
        const inlineSheet: SheetRequest[] =
          mode !== "personalized"
            ? [{ formId: def.id }]
            : !persist
            ? [sample ? { formId: def.id, studentId: sample.studentId, name: sample.name, groupName: groupName(sample.groupId) } : { formId: def.id }]
            : [];
        const withPageBreak = (nodes: any[]) => (nodes.length ? [{ text: "", pageBreak: "before" }, ...nodes] : []);

        files.push({
          name: `${title} - Forma ${def.label}`,
          def: {
            pageMargins: this.bodyGeometry(config).pageMargins,
            header,
            info: { title: `${title} — Forma ${def.label}`, author: "ExamHub" },
            content: [
              {
                text: `Nombre: _______________________________   Fecha: ${dateText}   Grado: ${config.grade || "____"}   Forma: ${def.label}`,
                alignment: "center",
                margin: [0, 0, 0, 10],
              },
              await this.buildExamBody(form.sequence, config),
              ...withPageBreak(buildSheetsContent(sheetCtx, inlineSheet)),
              ...(config.includeTeacherKey
                ? withPageBreak(buildSheetsContent(sheetCtx, [{ formId: def.id, withKey: true }]))
                : []),
            ],
          },
        });
      }

      if (persist && mode === "personalized") {
        const spares = this.spareCount;
        const requests: SheetRequest[] = [
          ...roster.map((r) => ({
            formId: r.formId,
            studentId: r.studentId,
            name: r.name,
            groupName: groupName(r.groupId),
          })),
          ...forms.flatMap((f) => Array.from({ length: spares }, () => ({ formId: f.id }))),
        ];
        const labelOf = (formId: string) => forms.find((f) => f.id === formId)?.label ?? formId;
        const copies = copiesPerForm(roster, forms.map((f) => f.id), spares);
        const delivery = deliveryListContent(
          title,
          groupOrder.map((gid) => ({
            groupName: groupName(gid) ?? "",
            students: roster.filter((r) => r.groupId === gid).map((r) => ({ name: r.name, formLabel: labelOf(r.formId) })),
          })),
          forms.map((f) => ({ formLabel: f.label, count: copies[f.id] }))
        );
        files.push({ name: `${title} - Hojas de respuesta`, def: sheetsDocument(sheetCtx, requests, delivery) });
      }

      if (persist) {
        this.saved = {
          id: assessmentId,
          title,
          files,
          message:
            mode === "personalized"
              ? `Imprime los cuadernillos y las ${roster.length} hojas con nombre.`
              : "Imprime los cuadernillos; ya puedes calificarla desde Evaluaciones.",
        };
      }
      await this.deliver(files, title);
      return true;
    } catch (err) {
      console.error("Error generando el examen:", err);
      this.toast.danger("No pudimos generar el examen.", "ExamHub", 4000);
      return false;
    } finally {
      this.isGenerating = false;
    }
  }

  /** Burbujas de una pregunta en la hoja (0 = sin burbujas). */
  private lettersFor(q: Document): number {
    if (!hasBubbles(q)) return 0;
    return getQuestionKind(q) === QuestionKind.TRUE_FALSE ? 2 : q.options?.length ?? 0;
  }

  /** Letras del examen = máximo de opciones entre preguntas con burbujas. */
  private letterCountFor(items: Document[]): number {
    return Math.min(
      ALPHABET.length,
      Math.max(
        2,
        ...items
          .filter((d) => d.type === objectType.QUESTION)
          .map((q) => this.lettersFor(q))
      )
    );
  }

  private async buildHeader(config: any): Promise<any> {
    if (config.headerType === "image") {
      return {
        image: await this.getBase64ImageFromURL(this.logoBase64 ?? "assets/headerexamhub.webp"),
        opacity: 1,
        width: 580,
        alignment: "center",
      };
    }
    return {
      margin: 10,
      columns: [
        {
          image: await this.getBase64ImageFromURL(this.logoBase64 ?? "assets/logoexamhub.webp"),
          opacity: 0.5,
          width: 80,
        },
        [
          { text: config.institution, alignment: "center", fontSize: 18, bold: true },
          { text: config.title, alignment: "center", fontSize: 16, bold: true },
          { text: config.place, alignment: "center", fontSize: 12, bold: false },
          { text: config.subtitle, style: "subtitle", alignment: "center", fontSize: 11, bold: false },
        ],
      ],
    };
  }

  /**
   * Cuerpo del cuadernillo para pdfmake.
   *
   *   - Numeración continua (las lecturas no se numeran).
   *   - Simulacro: título de prueba ANTES de la lectura o pregunta que
   *     abre cada prueba.
   *   - 1 columna: flujo normal; ninguna pregunta se parte entre páginas.
   *   - 2 columnas: reparto tipo periódico con alturas estimadas
   *     (domain/columnPacking.ts); lecturas largas a ancho completo.
   */
  private async buildExamBody(exam: Document[], config: any): Promise<any> {
    const is2Col = config.layout === "2col";
    const geo = this.bodyGeometry(config);
    const fullW = geo.usableWidth;
    const colW = is2Col ? (fullW - geo.columnGap) / 2 : fullW;
    const enuncFontSize = is2Col ? 10 : 11.5;
    const optFontSize = is2Col ? 9.5 : 11;
    const numberColWidth = is2Col ? 18 : 22;
    const optionLetterWidth = is2Col ? 13 : 16;
    const spacing = Number(config.questionSpacing ?? DEFAULT_QUESTION_SPACING);
    const stemW = colW - numberColWidth - 4;
    const optW = stemW - optionLetterWidth - 2;

    type Block = PackBlock & {
      build: (wide: boolean) => any;
    };
    const blocks: Block[] = [];
    let qNumber = 0;
    let currentTest: string | undefined;

    const sectionHeader = (testId: string): Block => {
      const node = {
        text: (getTest(testId)?.label ?? testId).toUpperCase(),
        bold: true,
        fontSize: enuncFontSize + 1,
        color: "#3730a3",
        margin: [0, 4, 0, 6],
      };
      return {
        height: (enuncFontSize + 1) * LINE_HEIGHT + 10,
        keepWithNext: true,
        build: () => node,
      };
    };

    for (let idx = 0; idx < exam.length; idx++) {
      const item = exam[idx];

      // Título de prueba antes del bloque que la abre (lectura o pregunta).
      const blockTest =
        item.type === objectType.PASSAGE
          ? exam.slice(idx + 1).find((d) => d.type === objectType.QUESTION)?.test
          : item.test;
      if (config.simulacro && blockTest && blockTest !== currentTest) {
        currentTest = blockTest;
        blocks.push(sectionHeader(blockTest));
      }

      if (item.type === objectType.PASSAGE) {
        const text = item.passageText ?? "";
        const titleH = (enuncFontSize + 1) * LINE_HEIGHT + 3;
        const makeNode = async (width: number) => {
          const body = await textToPdfNode(text, width, enuncFontSize);
          if (!body.image) {
            Object.assign(body, { color: "#1f2937", fontSize: enuncFontSize, alignment: "justify" });
          }
          return {
            stack: [
              { text: item.name, bold: true, fontSize: enuncFontSize + 1, color: "#92400e", margin: [0, 0, 0, 3] },
              body,
            ],
            margin: [0, 4, 0, 8],
          };
        };
        const colNode = await makeNode(colW);
        const wideNode = is2Col ? await makeNode(fullW) : colNode;
        const bodyH = (node: any, width: number) =>
          node.stack[1].image ? node.stack[1].height ?? 0 : estimateTextHeight(text, width, enuncFontSize);
        blocks.push({
          height: titleH + bodyH(colNode, colW) + 12,
          fullHeight: titleH + bodyH(wideNode, fullW) + 12,
          keepWithNext: true,
          build: (wide) => (wide ? wideNode : colNode),
        });
        continue;
      }

      // ----- Pregunta -----
      qNumber++;
      const kind = getQuestionKind(item);
      const hasOptions =
        kind === QuestionKind.MULTIPLE_CHOICE_SINGLE || kind === QuestionKind.TRUE_FALSE;

      const stemNode = await textToPdfNode(item.name, stemW, enuncFontSize, true);
      if (!stemNode.image) Object.assign(stemNode, { bold: true, fontSize: enuncFontSize });
      let height = stemNode.image
        ? stemNode.height ?? 0
        : estimateTextHeight(item.name, stemW, enuncFontSize, true);

      const subBlocks: any[] = [];
      if (hasOptions && item.options) {
        for (let i = 0; i < item.options.length; i++) {
          const opt = item.options[i];
          const optNode = await textToPdfNode(opt.content, optW, optFontSize);
          if (!optNode.image) optNode.fontSize = optFontSize;
          height +=
            (optNode.image ? optNode.height ?? optFontSize * LINE_HEIGHT : estimateTextHeight(opt.content, optW, optFontSize)) + 2;
          subBlocks.push({
            columns: [
              { text: `${ALPHABET[i]}.`, width: optionLetterWidth, fontSize: optFontSize },
              optNode,
            ],
            columnGap: 2,
            margin: [0, 1, 0, 1],
          });
        }
        height += 3;
      } else if (kind === QuestionKind.OPEN) {
        const lineCount = is2Col ? 4 : 6;
        for (let i = 0; i < lineCount; i++) {
          subBlocks.push({
            canvas: [{ type: "line", x1: 0, y1: 0, x2: stemW, y2: 0, lineWidth: 0.5, lineColor: "#9ca3af" }],
            margin: [0, 16, 0, 0],
          });
        }
        height += lineCount * 16 + 4;
      } else if (kind === QuestionKind.NUMERIC) {
        subBlocks.push({ text: "Respuesta: ______________________", margin: [0, 4, 0, 0], fontSize: optFontSize });
        height += optFontSize * LINE_HEIGHT + 4;
      }

      const node = {
        columns: [
          { text: `${qNumber}.`, width: numberColWidth, bold: true, fontSize: enuncFontSize },
          { stack: [{ ...stemNode, margin: [0, 0, 0, 3] }, ...subBlocks], width: "*" },
        ],
        columnGap: 4,
        margin: [0, 0, 0, spacing],
        unbreakable: true,
      };
      blocks.push({ height: height + spacing + 3, build: () => node });
    }

    if (!is2Col) return { stack: blocks.map((b) => b.build(false)) };

    // Margen de seguridad: la estimación nunca es exacta.
    const safety = 0.95;
    const segments = packColumns(blocks, {
      firstPageHeight: (geo.pageContentHeight - geo.firstPageOffset) * safety,
      pageHeight: geo.pageContentHeight * safety,
    });
    return {
      stack: segments.map((seg) =>
        seg.kind === "full"
          ? { ...blocks[seg.index].build(true), ...(seg.newPage ? { pageBreak: "before" } : {}) }
          : {
              columns: [
                { stack: seg.left.map((i) => blocks[i].build(false)), width: "*" },
                { stack: seg.right.map((i) => blocks[i].build(false)), width: "*" },
              ],
              columnGap: geo.columnGap,
              ...(seg.newPage ? { pageBreak: "before" } : {}),
            }
      ),
    };
  }

  /** Márgenes y alturas útiles del cuadernillo (A4 en pt). */
  private bodyGeometry(config: any) {
    const top = config.headerType === "image" ? 130 : 112;
    const bottom = 50;
    return {
      pageMargins: [40, top, 40, bottom] as [number, number, number, number],
      usableWidth: 595 - 80,
      columnGap: 18,
      pageContentHeight: 842 - top - bottom,
      /** Línea de Nombre/Fecha/Grado al inicio de la primera página. */
      firstPageOffset: 28,
    };
  }
}

function toIsoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "2026-10-07" → "7/10/2026" sin desfase de zona horaria. */
function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

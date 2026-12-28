import { Injectable } from "@angular/core";
import { Auth, onAuthStateChanged } from "@angular/fire/auth";
import { BehaviorSubject, Observable } from "rxjs";
import { ToastService } from "./toast.service";
import { objectType } from "../models/objectType.enum";
import { Document } from "../models/folder.model";
import { ExamSetup } from "../domain/examSetup";

const STORAGE_PREFIX = "examhub.examenEnCurso.";

/**
 * Maneja el "examen actual" — la lista de preguntas que el profesor
 * fue seleccionando del banco para generar el PDF.
 *
 * Se guarda en el dispositivo por usuario: recargar la página o cerrar
 * la app no borra la selección.
 */
@Injectable({
  providedIn: "root",
})
export class QuestionService {
  private questionsSubject: BehaviorSubject<Document[]> = new BehaviorSubject<
    Document[]
  >([]);
  private questions: Document[] = [];
  private uid: string | null = null;
  /** Configuración que "Generar examen" aplica al abrirse (duplicar). */
  private pendingSetup: Partial<ExamSetup> | null = null;

  constructor(private toast: ToastService, private auth: Auth) {
    onAuthStateChanged(this.auth, (user) => {
      this.uid = user?.uid ?? null;
      this.questions = this.restore();
      this.questionsSubject.next(this.questions);
    });
  }

  private get storageKey(): string | null {
    return this.uid ? `${STORAGE_PREFIX}${this.uid}` : null;
  }

  private restore(): Document[] {
    const key = this.storageKey;
    if (!key) return [];
    try {
      const raw = localStorage.getItem(key);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.map((d: any) => Document.fromPlainObject(d)) : [];
    } catch {
      return [];
    }
  }

  private emit(): void {
    this.questionsSubject.next(this.questions);
    const key = this.storageKey;
    if (!key) return;
    try {
      if (this.questions.length === 0) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, JSON.stringify(this.questions.map((d) => Document.toPlainObject(d))));
      }
    } catch (err) {
      console.warn("No se pudo guardar el examen en curso en el dispositivo:", err);
    }
  }

  get currentCount(): number {
    return this.questions.length;
  }

  /** Reemplaza la selección completa (crear a partir de otra evaluación). */
  replaceExam(items: Document[], setup: Partial<ExamSetup> | null = null): void {
    this.questions = [...new Map(items.map((d) => [d.id, d])).values()];
    this.pendingSetup = setup;
    this.emit();
  }

  /** Entrega la configuración pendiente una sola vez. */
  takePendingSetup(): Partial<ExamSetup> | null {
    const setup = this.pendingSetup;
    this.pendingSetup = null;
    return setup;
  }

  getQuestions(): Observable<Document[]> {
    return this.questionsSubject.asObservable();
  }

  addQuestion(question: Document): void {
    // Aceptamos preguntas Y lecturas (passages) — los passages se
    // renderizan como bloques de contexto en el PDF, antes de las
    // preguntas hijas.
    if (
      question.type !== objectType.QUESTION &&
      question.type !== objectType.PASSAGE
    ) {
      console.error(
        "Solo se pueden agregar preguntas o lecturas al examen actual."
      );
      return;
    }

    const exists = this.questions.some((q) => q.id === question.id);
    if (exists) {
      // Si ya está, no lo agregamos otra vez — pero tampoco mostramos
      // toast porque es común agregar masivamente y los duplicados
      // son normales.
      return;
    }

    this.questions.push(question);
    this.emit();
  }

  removeQuestion(questionId: string): void {
    const questionIndex = this.questions.findIndex((q) => q.id === questionId);
    if (questionIndex === -1) {
      this.toast.warning(
        "No se encontró la pregunta a quitar.",
        "ExamHub",
        2000
      );
      return;
    }

    this.questions.splice(questionIndex, 1);
    this.emit();
  }

  discardExam(): void {
    this.questions = [];
    this.pendingSetup = null;
    this.emit();
  }
}

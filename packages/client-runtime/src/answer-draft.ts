import type { Question } from "@capinaut/contracts";

/**
 * The analyst's answers to a Needs you question card, while they're being
 * picked. A card can hold several questions; the answers go to the harness
 * together, once every question has one. A single single-choice question is
 * answered with one click.
 */
export type AnswerDraft = Readonly<Record<string, { readonly chosen: ReadonlyArray<string>; readonly reply: string }>>;

type QuestionShape = Pick<Question, "question" | "multiSelect"> & { readonly options: ReadonlyArray<{ readonly label: string }> };

export const emptyDraft: AnswerDraft = {};

const entry = (draft: AnswerDraft, question: string) => draft[question] ?? { chosen: [], reply: "" };

export const sendsOnClick = (questions: ReadonlyArray<QuestionShape>) =>
  questions.length === 1 && questions[0]!.multiSelect === false;

/** Picks an option: it replaces the choice, or toggles it on a multiple-choice question. */
export const chooseOption = (draft: AnswerDraft, question: QuestionShape, label: string): AnswerDraft => {
  const current = entry(draft, question.question);
  const chosen = question.multiSelect
    ? current.chosen.includes(label)
      ? current.chosen.filter((l) => l !== label)
      : [...current.chosen, label]
    : [label];
  return { ...draft, [question.question]: { ...current, chosen } };
};

export const writeReply = (draft: AnswerDraft, question: QuestionShape, reply: string): AnswerDraft => ({
  ...draft,
  [question.question]: { ...entry(draft, question.question), reply },
});

const answerTo = (question: QuestionShape, draft: AnswerDraft) => {
  const { chosen, reply } = entry(draft, question.question);
  if (reply.trim() !== "") return reply.trim();
  const ordered = question.options.map((o) => o.label).filter((label) => chosen.includes(label));
  return ordered.length > 0 ? ordered.join(", ") : undefined;
};

/** The answers keyed by question, or undefined while a question is unanswered. */
export const answersFrom = (questions: ReadonlyArray<QuestionShape>, draft: AnswerDraft): Record<string, string> | undefined => {
  const answers: Record<string, string> = {};
  for (const question of questions) {
    const answer = answerTo(question, draft);
    if (answer === undefined) return undefined;
    answers[question.question] = answer;
  }
  return answers;
};

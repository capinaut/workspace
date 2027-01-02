/**
 * The Sign dialog in words (docs/ui/slice-3.md#5-sign): what will be signed, what the analyst confirms, and what
 * they're told first. Pure, so every Client says the same.
 */
import type { SignCheck, SignProblem, SignWarning, Thesis, ThesisDocument } from "@capinaut/contracts";
import { type MarkInText, passageOf } from "./document-display.ts";
import { convictionWord, fairValueUnit, fieldSaysAt, signedWith, verdictWord } from "./thesis-display.ts";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A problem citation as the dialog lists it. */
export interface SignProblemLine {
  readonly problem: SignProblem;
  /** What the Thesis says there. */
  readonly claim: string;
  /** Where **Fix** goes; none when the page doesn't show the mark. */
  readonly mark?: MarkInText;
}

const WORST: Record<SignProblem["state"], number> = { broken: 0, toCheck: 1, unreachable: 2 };

/** The problem citations, the broken ones first and then in reading order (`order` is `thesisMarks`). */
export const signProblems = (document: Pick<ThesisDocument, "thesis" | "text" | "bodyStart">, check: SignCheck, order: ReadonlyArray<MarkInText>): ReadonlyArray<SignProblemLine> => {
  const { thesis, text, bodyStart } = document;
  const place = (problem: SignProblem) => order.findIndex((m) => m.at === problem.at && m.citation.id === problem.citationId);
  return [...check.problems]
    .sort((a, b) => WORST[a.state] - WORST[b.state] || place(a) - place(b))
    .map((problem) => {
      const mark = order[place(problem)];
      const claim = problem.at < bodyStart ? fieldSaysAt(thesis, problem.at) : mark && passageOf(text.slice(bodyStart), mark.citation.id, mark.ordinal);
      return { problem, claim: claim ?? "", ...(mark ? { mark } : {}) };
    });
};

/** The name of a problem's state, by itself. */
export const signProblemWord = (state: SignProblem["state"]): string =>
  state === "broken" ? "Broken" : state === "toCheck" ? "To check" : "The provider didn’t answer";

const counted = ({ problems, cannotCheck }: SignCheck) => {
  const count = (state: SignProblem["state"]) => problems.filter((p) => p.state === state).length;
  return { broken: count("broken"), toCheck: count("toCheck"), unreachable: count("unreachable"), cannotCheck };
};

/** "Sign v1", "Sign v1 with 2 broken citations", "Sign v2 with 3 problem citations". */
export const signButton = (check: SignCheck): string => {
  const words = signedWith(counted(check));
  return `Sign v${check.version}${words === undefined ? "" : words.replace(/^signed/, "").replace(/:.*$/, "")}`;
};

/** The call and its fair value in a line each. */
export const signSummary = (thesis: Thesis): { readonly verdict: string; readonly fairValue: string } => {
  const { verdict, conviction, valuation } = thesis;
  const { low, high, ...unit } = valuation?.fairValue ?? {};
  return {
    verdict: verdict === undefined ? "None yet" : [verdictWord(verdict), conviction && `with ${convictionWord(conviction)}`].filter(Boolean).join(" "),
    fairValue: valuation?.fairValue === null ? "None. The full case should say why" : low || high ? `${[low?.text, high?.text].filter(Boolean).join(" to ")} ${fairValueUnit(unit)}`.trim() : "None yet",
  };
};

/** What signing accepts without a confirmation: citations nothing can be compared with, the agent's own thresholds, and questions left open. */
export const signAccepts = (thesis: Thesis, check: SignCheck): ReadonlyArray<string> => {
  const suggested = [...thesis.pillars, ...thesis.killCriteria].filter((i) => i.suggested).length;
  const open = thesis.questions.filter((q) => q.status !== "answered" && q.status !== "skipped").length;
  return [
    ...(check.cannotCheck > 0 ? [`${plural(check.cannotCheck, "citation")} can’t be checked: ${check.cannotCheck === 1 ? "its source has" : "their sources have"} no passage to compare`] : []),
    ...(suggested > 0 ? [`${plural(suggested, "threshold")} the agent chose itself: signing says ${suggested === 1 ? "it’s" : "they’re"} right`] : []),
    ...(open > 0 ? [`${plural(open, "question")} of the agent’s you haven’t answered: ${open === 1 ? "it stays" : "they stay"} open in the signed version`] : []),
  ];
};

/** `file`: what it's signed as (`SignCheck.file`). */
export const signWarning = (warning: SignWarning, file: string): string => {
  switch (warning._tag) {
    case "NoObjection":
      return "The strongest objection is empty.";
    case "SignedSince":
      return warning.against === undefined
        ? `v${warning.version} is signed already, and this wasn’t written against it.`
        : `v${warning.version} was signed since this was started, which was written against v${warning.against}.`;
    case "SignedFileChanged":
      return `${file} was changed after v${warning.version} was signed. This replaces it, without that change.`;
    case "UnsignedFileReplaced":
      return `There’s a ${file} that isn’t signed. This replaces it; what it says stays only in its history.`;
    case "ProseVerdict":
      return `The full case says ${verdictWord(warning.says)}, and the verdict is ${verdictWord(warning.field)}.`;
    case "ProseConviction":
      return `The full case says ${convictionWord(warning.says)}, and the field ${warning.field === undefined ? "is empty" : `says ${convictionWord(warning.field)}`}.`;
    case "Lacks":
      return warning.message;
  }
};

/** Why the Host didn't sign, or put a signed Thesis back. */
export const signRefusal = (error: { readonly _tag: string; readonly reason?: string }): string => {
  if (error._tag === "Disconnected") return "The Host isn’t connected.";
  switch (error.reason) {
    case "notOpen":
      return "There’s nothing to sign here any more.";
    case "changed":
    case "unconfirmed":
      return "Something changed since you opened this. Look at it again, and then sign.";
    case "checking":
      return "Its citations are being checked. Sign once they are.";
    case "incomplete":
      return "It isn’t complete yet.";
    case "otherMandate":
      return "The file it would be signed as is another Mandate’s Thesis.";
    case "noSigner":
      return "Say who signs first.";
    case "notWritten":
      return "The Host couldn’t write the files, so nothing was signed or changed.";
  }
  return "The Host couldn’t do it.";
};

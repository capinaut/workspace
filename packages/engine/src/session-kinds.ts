import { isFieldNote, type PlaybookRef, type SessionKind, type SideQuestion } from "@capinaut/contracts";

// What a Harness session may write in its Dossier follows from its kind
// (docs/ui/sessions.md). The permission policy refuses a tool call by these
// rules before it runs; what a shell command gets past it is undone by them
// (research-files.ts).

/** The analyst's signed files and drafts, from the Dossier's folder (FORMAT.md §2): the Theses, earlier versions, Decisions. Folders by their own names too. */
export const isSignedOrDraft = (path: string): boolean => /^(thesis(-[^/]+)?\.md|(drafts|history|decisions)(\/.*)?)$/.test(path);

/** The parts of a Dossier no session writes. */
export const isAnalystOnly = (path: string): boolean => isSignedOrDraft(path) || isFieldNote(path);

/** Whether a session of this kind may write a file, or in a folder, of its Dossier's. */
export const mayWrite = (kind: SessionKind["_tag"], path: string): boolean => {
  switch (kind) {
    case "Method":
      return !isAnalystOnly(path);
    case "ThesisDraft":
    case "DecisionProposal":
      return /^(proposals|calcs|\.scratch)(\/|$)/.test(path);
    case "SideQuestion":
      return false;
  }
};

/** What sessions stored before kinds have in place of one. */
interface OldKind {
  readonly methodPath: string;
  readonly methodName: string;
  readonly playbooks: ReadonlyArray<PlaybookRef>;
  readonly sideQuestion?: SideQuestion;
}

/** A session record as stored, with its kind, also when it was stored before there were any. */
export const withKind = (stored: Record<string, unknown>): Record<string, unknown> & { readonly kind: SessionKind } => {
  if (stored["kind"] !== undefined) return stored as Record<string, unknown> & { readonly kind: SessionKind };
  const { methodPath, methodName, playbooks, sideQuestion, ...rest } = stored as Record<string, unknown> & OldKind;
  return {
    ...rest,
    kind: sideQuestion !== undefined ? { _tag: "SideQuestion", ...sideQuestion } : { _tag: "Method", path: methodPath, name: methodName, playbooks },
  };
};

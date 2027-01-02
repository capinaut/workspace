import { type MandateThesis, signedVersionOf } from "@capinaut/contracts";
import { convictionWord, verdictWord } from "./thesis-display.ts";

// A Dossier's Mandates in its header (docs/ui/slice-3.md#7-several-mandates): a badge each, and which one's Thesis the
// tab, the key facts and a Side question are about.

/**
 * The Mandate in view: whose Thesis `path` is (a signed file, a draft, a proposal or an earlier version); for anything
 * else, or with none open, the one picked last (`picked`, its signed file), else the Dossier's first.
 */
export const thesisInView = (theses: ReadonlyArray<MandateThesis>, path: string | undefined, picked: string | undefined): MandateThesis | undefined => {
  const file = path === undefined ? undefined : (signedVersionOf(path)?.thesisPath ?? path);
  return (
    (file === undefined ? undefined : theses.find((t) => t.file === file || t.draft === file || t.proposals.includes(file))) ??
    theses.find((t) => t.file === picked) ??
    theses[0]
  );
};

/** The Mandate `M` goes to, after the one in view; undefined when there's no other. */
export const nextThesis = (theses: ReadonlyArray<MandateThesis>, file: string | undefined): MandateThesis | undefined =>
  theses.length < 2 ? undefined : theses[(theses.findIndex((t) => t.file === file) + 1) % theses.length];

export interface ThesisBadge {
  /** The signed verdict; none before one is signed. */
  readonly verdict: string | undefined;
  readonly mandate: string | undefined;
  /** What's under way for it, and whose turn it is. */
  readonly next?: { readonly says: string; readonly whose: "analyst" | "agent" };
  readonly title: string;
}

/** `drafting`: a session is drafting for the Mandate now. */
export const thesisBadge = ({ file, mandate, live, draft, proposals }: MandateThesis, drafting: boolean): ThesisBadge => {
  const of = live === undefined ? "a Thesis" : "a next version";
  const next: ThesisBadge["next"] =
    draft !== undefined
      ? { says: live === undefined ? "your draft isn’t signed yet" : "your draft of the next version isn’t signed yet", whose: "analyst" }
      : proposals.length > 0
        ? { says: `the agent proposes ${of}`, whose: "agent" }
        : drafting
          ? { says: `the agent is drafting ${of}`, whose: "agent" }
          : undefined;
  const signed = live === undefined ? "No signed Thesis" : ["Signed Thesis", live.version !== undefined ? `v${live.version}` : undefined, live.conviction && convictionWord(live.conviction)].filter(Boolean).join(" · ");
  return {
    verdict: live === undefined ? undefined : live.verdict ? verdictWord(live.verdict) : "No verdict",
    mandate: mandate?.name,
    ...(next ? { next } : {}),
    title: [signed, mandate?.path ?? file, next?.says].filter(Boolean).join(" · "),
  };
};

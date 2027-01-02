import { allowed, openedHealth, type MarkInText, type ViewerTarget } from "@capinaut/client-runtime";
import type { Citation } from "@capinaut/contracts";
import { CandidateSources } from "./CandidateSources.tsx";
import type { Reading } from "./reading.ts";
import { type PanelControls } from "./SidePanel.tsx";
import { SideQuestionPanel } from "./SideQuestion.tsx";
import { Viewer, type ViewerProps } from "./Viewer.tsx";

/** What a file's side panel holds: a citation in the document viewer, candidate sources for a selection, or a Side question about it. */
export function ReadingPanel({
  reading,
  controls,
  ...viewer
}: { reading: Reading; controls: PanelControls } & Pick<ViewerProps, "citePassage" | "passage" | "notFixedHere" | "onFixInDraft">) {
  const { file, order, target, asking, candidateSearch, sideQuestion, navigation } = reading;
  if (asking !== undefined) {
    return (
      <SideQuestionPanel
        under={sideQuestion.under}
        draft={sideQuestion.draft}
        asked={sideQuestion.asked}
        passageFound={sideQuestion.passageFound}
        onAsked={sideQuestion.onAsked}
        controls={controls}
      />
    );
  }
  if (candidateSearch !== undefined) {
    return (
      <CandidateSources
        dossierId={file.dossierId}
        notePath={file.path}
        {...candidateSearch}
        controls={controls}
        onAsk={sideQuestion.under.ok ? allowed(() => sideQuestion.askAbout(candidateSearch.target.selection)) : sideQuestion.under}
      />
    );
  }
  if (target === undefined) return null;
  return (
    <Viewer
      dossierId={file.dossierId}
      notePath={file.path}
      target={target}
      noteCitation={target.path === file.path ? openedCitation(file.citations, order, target) : undefined}
      position={reading.index >= 0 ? { index: reading.index, total: order.length } : undefined}
      controls={controls}
      onOpen={reading.open}
      onStep={reading.step}
      inSelection={navigation.inSelection}
      searchInstead={navigation.searchInstead}
      onNextFlagged={reading.following !== undefined ? reading.reviewNext : undefined}
      calcFiles={reading.calcFiles}
      newNote={reading.newNote}
      ownKeys={reading.ownKeys}
      asSigned={file.earlier === undefined ? undefined : file.path}
      {...viewer}
    />
  );
}

/** The file's citation the viewer opened, with the health it shows (`openedHealth`). */
const openedCitation = (citations: ReadonlyArray<Citation>, order: ReadonlyArray<MarkInText>, target: ViewerTarget): Citation | undefined => {
  const citation = citations.find((c) => c.id === target.citationId);
  if (citation === undefined) return undefined;
  const { health: _health, ...rest } = citation;
  const health = openedHealth(order, citation, target.marker);
  return health === undefined ? rest : { ...rest, health };
};


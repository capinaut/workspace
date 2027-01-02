import { type ReactNode, useEffect, useRef, useState } from "react";
import { type PanelControls } from "./SidePanel.tsx";

/** Below this the text is too narrow to read beside the viewer: the viewer becomes the document page. */
const MIN_NOTE = 380;
const MIN_VIEWER = 360;
const WIDTH_KEY = "capinaut.viewerWidth";

const storedWidth = () => {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(value) && value >= MIN_VIEWER ? value : undefined;
  } catch {
    return undefined;
  }
};

/**
 * A text with its side panel: beside it, with a divider to drag, or as the
 * page when the text would get too narrow. `panel` is drawn while it's open;
 * else `aside` takes its place. `fits`: the panel gives way to the text, as long as both have room.
 */
export function SplitView({
  file,
  panel,
  onBack,
  onClose,
  aside,
  fits = false,
  children,
}: {
  file: PanelControls["file"];
  panel: ((controls: PanelControls) => ReactNode) | undefined;
  onBack: (() => void) | undefined;
  onClose: () => void;
  aside?: ReactNode;
  fits?: boolean;
  children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const [viewerWidth, setViewerWidth] = useState(() => storedWidth() ?? Math.round(window.innerWidth * 0.42));
  const [pageChosen, setPageChosen] = useState(false);
  const tooNarrow = width > 0 && width < MIN_NOTE + MIN_VIEWER;
  const mode: "beside" | "page" = pageChosen || tooNarrow || (!fits && width > 0 && width - viewerWidth < MIN_NOTE) ? "page" : "beside";
  const shownWidth = Math.max(MIN_VIEWER, Math.min(viewerWidth, width - MIN_NOTE));
  const remember = (value: number) => {
    setViewerWidth(value);
    try {
      localStorage.setItem(WIDTH_KEY, String(Math.round(value)));
    } catch {
      // A private window: the width is only for this visit.
    }
  };
  const beside = () => {
    setPageChosen(false);
    if (width - viewerWidth < MIN_NOTE) remember(Math.round(width * 0.42));
  };
  const drag = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = container.current;
    if (element === null) return;
    // Dragging mustn't select the text it passes over.
    event.preventDefault();
    document.body.classList.add("dragging-divider");
    event.currentTarget.setPointerCapture(event.pointerId);
    const right = element.getBoundingClientRect().right;
    const move = (moved: PointerEvent) => {
      const next = right - moved.clientX;
      if (element.clientWidth - next < MIN_NOTE) {
        setPageChosen(true);
        up();
        return;
      }
      remember(Math.max(MIN_VIEWER, next));
    };
    const up = () => {
      document.body.classList.remove("dragging-divider");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const controls: PanelControls = { file, mode, onBeside: tooNarrow ? undefined : beside, onPage: () => (mode === "page" ? beside() : setPageChosen(true)), onBack, onClose };

  return (
    <div ref={container} className="relative flex h-full">
      <div className={`min-w-0 flex-1 overflow-auto ${panel !== undefined && mode === "page" ? "hidden" : ""}`}>{children}</div>
      {panel !== undefined ? (
        <>
          {mode === "beside" && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Drag to resize the viewer"
              onPointerDown={drag}
              className="viewer-divider"
            />
          )}
          <div className="min-w-0 shrink-0" style={mode === "page" ? { flex: 1 } : { width: shownWidth }}>
            {panel(controls)}
          </div>
        </>
      ) : (
        aside
      )}
    </div>
  );
}

/**
 * "(section N)" cross-references in a note
 * (docs/ui/notes-and-citations.md#navigate-to-source, step 2). Agent-written
 * notes point at their own numbered headings in prose, e.g. "(section 2)"
 * for `## 2. Debt Structure`. The reading view links each one to its heading,
 * but only when the note has a heading with that number (the web's
 * `sectionLinks` rehype plugin); Navigate to source follows one.
 */

/** The id a heading numbered `number` gets, e.g. "section-2-3" for 2.3. */
export const sectionAnchor = (number: string) => `section-${number.replaceAll(".", "-")}`;

/** An ATX heading line of the Markdown (`## 2. Debt Structure`, its closing `#`s left out): its text. */
const HEADING_LINE = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
export const headingText = (line: string): string | undefined => HEADING_LINE.exec(line)?.[1]?.trim();

/** A heading's number, e.g. "2.3" in "2.3 Covenants" or "2." in "2. Debt Structure". */
export const NUMBERED = /^\s*(\d+(?:\.\d+)*)\.?(?:\s|$)/;
/** A "(section N)" cross-reference: the label in the link, then N. */
export const REFERENCE = /\((section (\d+(?:\.\d+)*))\)/gi;

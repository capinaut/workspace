import * as Schema from "effect/Schema";
import { commandPayload } from "./command.ts";

/**
 * A Mandate (GLOSSARY: Mandate): plain Markdown in the research folder's `mandates/`, with its name in the front
 * matter. The analyst writes it in the note editor, as an Analyst note, under `ANALYST_NOTES`.
 */
export const isMandatePath = (path: string): boolean => /^mandates\/[^/\\]+\.md$/.test(path);

/** A Mandate's file, and its name (the file's, when it has none or isn't in the research folder). */
export const MandateRef = Schema.Struct({ path: Schema.String, name: Schema.String });
export type MandateRef = typeof MandateRef.Type;

/** Makes an empty Mandate; the Host names its file after it. */
export const CreateMandatePayload = commandPayload({ name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)) });
/** Copies the Harness Pack's example Mandates into `mandates/`; one already there by its file name stays. */
export const AddExampleMandatesPayload = commandPayload({});
/** Writes a Mandate at the end of the Dossier's `mandates`, in `dossier.md`; one that's there already stays where it is. */
export const AddDossierMandatePayload = commandPayload({ dossierId: Schema.String, mandatePath: Schema.String });
/** `dossier.md` couldn't be written, or its front matter isn't YAML the Host can change. */
export class AddDossierMandateRefused extends Schema.TaggedError<AddDossierMandateRefused>()("AddDossierMandateRefused", { dossierId: Schema.String }) {}
export const CreateMandateResult = Schema.Struct({ path: Schema.String });

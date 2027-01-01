import * as Schema from "effect/Schema";

/** What a Decision does (GLOSSARY: Decision; Harness Pack FORMAT.md §3.5). */
export const DecisionAction = Schema.Literals(["buy", "add", "hold", "trim", "sell", "watch"]);
export type DecisionAction = typeof DecisionAction.Type;

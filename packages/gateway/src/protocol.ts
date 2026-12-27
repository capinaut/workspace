// The Data Provider Protocol as the gateway sees it: the vendored tool
// definitions, the typed error shape, and small helpers for MCP results.
import { readFileSync } from "node:fs";

export type Json = Record<string, any>;

export type ToolDef = {
  name: string;
  description: string;
  annotations: Record<string, boolean>;
  inputSchema: Json;
  outputSchema?: Json;
  _meta?: Json;
};

const vendored = new URL("../vendor/protocol/", import.meta.url);

/** Tool definitions exactly as the protocol bundles them (protocol 0.1.0). */
export const PROTOCOL_TOOLS: ToolDef[] = JSON.parse(readFileSync(new URL("tools.json", vendored), "utf8"));
export const PROTOCOL_VERSION: string = PROTOCOL_TOOLS[0]?._meta?.["dev.capinaut/protocol"]?.version ?? "0.1.0";

/** The Data Provider tools by name: every one only reads (`readOnlyHint`), unlike the gateway's calc tools. */
export const DATA_PROVIDER_TOOLS: ReadonlyArray<string> = PROTOCOL_TOOLS.filter((t) => t.annotations["readOnlyHint"] === true).map((t) => t.name);

export const CORE_TOOLS = PROTOCOL_TOOLS.filter((t) => t._meta?.["dev.capinaut/protocol"]?.core).map((t) => t.name);

/** Capability name -> the protocol tools it unlocks. */
export const CAPABILITY_TOOLS: Record<string, string[]> = {};
for (const t of PROTOCOL_TOOLS) {
  const cap = t._meta?.["dev.capinaut/protocol"]?.capability as string | undefined;
  if (cap) (CAPABILITY_TOOLS[cap] ??= []).push(t.name);
}

export function protocolTool(name: string): ToolDef | undefined {
  return PROTOCOL_TOOLS.find((t) => t.name === name);
}

export function capabilityOf(tool: string): string | undefined {
  return protocolTool(tool)?._meta?.["dev.capinaut/protocol"]?.capability;
}

export type ErrorCode = "not_entitled" | "not_found" | "unsupported_capability" | "rate_limited" | "invalid_argument" | "internal";

/** The protocol's typed error: `{error: {code, message, ...}}`. */
export type ProtocolError = { error: { code: ErrorCode; message: string; [k: string]: unknown } };

export function protocolError(code: ErrorCode, message: string, extra: Json = {}): ProtocolError {
  return { error: { code, message, ...extra } };
}

/** An MCP CallTool result. */
export type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Json;
  isError?: boolean;
  _meta?: Json;
};

export const ERROR_META = "dev.capinaut/error";
export const GATEWAY_META = "dev.capinaut/gateway";

export function okResult(data: Json): ToolResult {
  return { structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] };
}

/** Error results never carry structuredContent (protocol §6). */
export function errorResult(err: ProtocolError, meta: Json = {}): ToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify(err) }], _meta: { ...meta, [ERROR_META]: err } };
}

export function isProtocolError(x: unknown): x is ProtocolError {
  return !!x && typeof x === "object" && !!(x as Json).error && typeof (x as Json).error.code === "string" && typeof (x as Json).error.message === "string";
}

// Public entry point. The workspace engine (TypeScript/Effect, founding spec
// §3.8) wraps `createGateway` in its own service; everything here is plain
// promises so that wrapping is a thin Effect.tryPromise layer.
import { Ledger } from "./calc/ledger.ts";
import { calcTools } from "./calc/tools.ts";
import { loadConfig, parseConfig, type GatewayConfig } from "./config.ts";
import { Gateway, type WorkspaceTool } from "./gateway.ts";
import { JsonlProvenanceLog, type ProvenanceSink } from "./provenance.ts";
import { Redactor } from "./secrets.ts";
import { McpUpstream, type Upstream } from "./upstream.ts";

export { Gateway, GATEWAY_PROVIDER_ID, type WorkspaceTool } from "./gateway.ts";
export { loadConfig, parseConfig, ConfigError, DEFAULT_AGENT_LIMITS, type GatewayConfig, type GatewayLimits, type ProviderConfig } from "./config.ts";
export { JsonlProvenanceLog, canonicalJson, sha256, type ProvenanceRecord, type ProvenanceSink } from "./provenance.ts";
export { gatewayDocumentId, namespace, parseNamespaced } from "./ids.ts";
export { serveHttp, serveStdio, mcpServer } from "./server.ts";
export { Ledger } from "./calc/ledger.ts";
export { KEY_ORDER, parseFields } from "./calc/citation.ts";
export { Redactor } from "./secrets.ts";
export type { Upstream, UpstreamResult } from "./upstream.ts";

export type CreateOptions = {
  env?: NodeJS.ProcessEnv;
  /** Replace the MCP upstream clients (tests, or plugin-provided providers). */
  upstreams?: Upstream[];
  provenance?: ProvenanceSink;
  /** Extra workspace tools (e.g. offered by plugins). */
  workspaceTools?: WorkspaceTool[];
  now?: () => Date;
};

export function createGateway(config: GatewayConfig, opts: CreateOptions = {}): { gateway: Gateway; redactor: Redactor } {
  const redactor = new Redactor();
  const upstreams = opts.upstreams ?? config.providers.map((p) => new McpUpstream(p, redactor, opts.env ?? process.env));
  const provenance = opts.provenance ?? new JsonlProvenanceLog(config.data_dir, redactor);
  const tools = [...(config.research_folder ? calcTools(new Ledger(config.research_folder, opts.now ? { now: opts.now } : {})) : []), ...(opts.workspaceTools ?? [])];
  return { gateway: new Gateway({ config, upstreams, provenance, redactor, workspaceTools: tools }), redactor };
}

export function createGatewayFromFile(path: string, opts: CreateOptions = {}) {
  return createGateway(loadConfig(path), opts);
}


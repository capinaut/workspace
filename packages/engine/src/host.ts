import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as Http from "node:http";
import { hostname } from "node:os";
import { join } from "node:path";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import {
  CONTRACT_VERSION,
  HostRpcs,
  type HostStatus,
  SESSION_PATH,
  WS_PATH,
  sessionSecretFromProtocols,
} from "@capinaut/contracts";
import packageJson from "../package.json" with { type: "json" };
import { type Device, openDeviceAuth } from "./device-auth.ts";
import { makeSubscriptionHub } from "./subscription-hub.ts";

export interface HostOptions {
  /** Where the Host keeps its identity and the devices allowed in. */
  readonly dataDir: string;
  /** 0 picks a free port. */
  readonly port: number;
  readonly hostName?: string;
  /** The `apps/web` build to serve. Without one, only the API answers. */
  readonly webRoot?: string;
}

export interface RunningHost {
  readonly hostId: string;
  readonly hostName: string;
  readonly port: number;
  readonly origin: string;
  /** Makes a new one-time sign-in link. */
  readonly issueLink: () => string;
  readonly stop: () => Promise<void>;
}

/** Slice 1 listens on loopback only. */
const LISTEN_HOST = "127.0.0.1";

export const HOST_FILE = "host.json";

interface HostFile {
  readonly hostId: string;
  readonly port?: number;
  readonly pid?: number;
}

export const readHostFile = (dataDir: string): HostFile | undefined => {
  const path = join(dataDir, HOST_FILE);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as HostFile) : undefined;
};

export const linkUrl = (origin: string, token: string) => `${origin}/#token=${token}`;

const json = (body: unknown, status = 200) => HttpServerResponse.jsonUnsafe(body, { status });

export const startHost = async (options: HostOptions): Promise<RunningHost> => {
  const auth = openDeviceAuth(options.dataDir);
  const hostId = readHostFile(options.dataDir)?.hostId ?? randomUUID();
  const hostName = options.hostName ?? hostname();
  const listening = Deferred.makeUnsafe<number>();

  const program = Effect.gen(function* () {
    const status = yield* makeSubscriptionHub<HostStatus>({
      startedAt: new Date().toISOString(),
      clients: 0,
    });
    let port = 0;

    // A page on another site can point its own hostname at 127.0.0.1 (DNS
    // rebinding). Answering only requests addressed to loopback stops it.
    const addressedToUs = (request: HttpServerRequest.HttpServerRequest) => {
      const host = request.headers["host"];
      return host === `${LISTEN_HOST}:${port}` || host === `localhost:${port}`;
    };
    const guarded = <E, R>(
      handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
    ): Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest.HttpServerRequest> =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        return addressedToUs(request) ? yield* handler : json({ error: "wrong_host" }, 421);
      });

    const deviceFromBearer = (request: HttpServerRequest.HttpServerRequest): Device | undefined => {
      const header = request.headers["authorization"] ?? "";
      return header.startsWith("Bearer ") ? auth.verify(header.slice("Bearer ".length)) : undefined;
    };

    const signIn = HttpRouter.add(
      "POST",
      SESSION_PATH,
      guarded(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const body = yield* request.json.pipe(Effect.orElseSucceed(() => ({})));
          const token = typeof (body as { token?: unknown }).token === "string" ? (body as { token: string }).token : "";
          const grant = auth.exchange(token);
          return grant === undefined ? json({ error: "link_refused" }, 401) : json(grant);
        }),
      ),
    );

    const checkSession = HttpRouter.add(
      "GET",
      SESSION_PATH,
      guarded(
        Effect.gen(function* () {
          const device = deviceFromBearer(yield* HttpServerRequest.HttpServerRequest);
          return device === undefined ? json({ error: "session_refused" }, 401) : json({ deviceId: device.id });
        }),
      ),
    );

    const rpc = HttpRouter.add(
      "GET",
      WS_PATH,
      guarded(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const secret = sessionSecretFromProtocols(request.headers["sec-websocket-protocol"]);
          const device = secret === undefined ? undefined : auth.verify(secret);
          if (device === undefined) return json({ error: "session_refused" }, 401);

          const handlers = HostRpcs.toLayer({
            "host.info": () =>
              Effect.succeed({
                hostId,
                hostName,
                engineVersion: packageJson.version,
                contractVersion: CONTRACT_VERSION,
                connection: { deviceId: device.id, onHost: device.onHost },
              }),
            "host.status": ({ resume }) => status.subscribe(resume),
          });
          const { protocol, httpEffect } = yield* RpcServer.makeProtocolWithHttpEffectWebsocket;
          yield* RpcServer.make(HostRpcs, { disableTracing: true, disableFatalDefects: true }).pipe(
            Effect.provideService(RpcServer.Protocol, protocol),
            Effect.provide(handlers),
            Effect.forkScoped,
          );
          yield* status.update((s) => ({ ...s, clients: s.clients + 1 }));
          yield* Effect.addFinalizer(() => status.update((s) => ({ ...s, clients: s.clients - 1 })));
          return yield* httpEffect;
        }).pipe(Effect.provide(RpcSerialization.layerJson)),
      ),
    );

    const web =
      options.webRoot !== undefined && existsSync(join(options.webRoot, "index.html"))
        ? HttpRouter.use((router) =>
            Effect.gen(function* () {
              const serveFile = yield* HttpStaticServer.make({ root: options.webRoot!, spa: true });
              yield* router.add("GET", "/*", guarded(serveFile));
            }),
          )
        : HttpRouter.add(
            "GET",
            "/*",
            guarded(Effect.succeed(HttpServerResponse.text("The web build is missing: npm run build", { status: 404 }))),
          );

    const routes = Layer.mergeAll(signIn, checkSession, rpc, web);
    const server = HttpRouter.serve(routes, { disableListenLog: true, disableLogger: true }).pipe(
      Layer.provideMerge(NodeHttpServer.layer(() => Http.createServer(), { host: LISTEN_HOST, port: options.port })),
    );

    yield* Effect.gen(function* () {
      const address = (yield* HttpServer.HttpServer).address;
      port = "port" in address ? address.port : 0;
      yield* Deferred.succeed(listening, port);
      return yield* Effect.never;
    }).pipe(Effect.provide(server));
  }).pipe(Effect.scoped);

  const fiber = Effect.runFork(program);
  const port = await Promise.race([
    Effect.runPromise(Deferred.await(listening)),
    Effect.runPromise(Fiber.join(fiber)).then(() => {
      throw new Error("The Host stopped while starting");
    }),
  ]);
  const origin = `http://${LISTEN_HOST}:${port}`;
  writeFileSync(join(options.dataDir, HOST_FILE), `${JSON.stringify({ hostId, port, pid: process.pid }, null, 2)}\n`, {
    mode: 0o600,
  });

  return {
    hostId,
    hostName,
    port,
    origin,
    issueLink: () => linkUrl(origin, auth.issueLinkToken()),
    stop: () => Effect.runPromise(Fiber.interrupt(fiber)).then(() => undefined),
  };
};

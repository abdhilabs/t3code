import { expect, it } from "@effect/vitest";
import { NodeHttpServer } from "@effect/platform-node";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Console from "effect/Console";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { HttpBody, HttpClient, HttpClientRequest, HttpRouter } from "effect/http";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as McpSessionRegistry from "./McpSessionRegistry.ts";
import * as ThreadTestkit from "./McpToolAccess.testkit.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectDocs from "../project/ProjectDocs.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";

const evidenceRoot = process.env.T3_AGENT_MEMORY_EVIDENCE_DIR;

it.effect("lists and calls memory_append through authenticated MCP with real docs Git", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* TestClock.setTime(Date.parse("2026-12-12T12:00:00Z"));
      const evidence = evidenceRoot;
      if (evidence) yield* fs.makeDirectory(evidence, { recursive: true });
      const base = yield* evidence
        ? fs.makeTempDirectory({ directory: evidence, prefix: "mcp-memory-" })
        : fs.makeTempDirectoryScoped();
      const projectId = ProjectId.make("memory-project");
      const threadId = ThreadId.make("thread:12345678-1234");
      const shell = { ...ThreadTestkit.liveThreadShell(threadId), projectId };
      const scope: McpInvocationContext.McpThreadInvocationScope = {
        environmentId: EnvironmentId.make("memory-environment"),
        requestNamespace: "memory-test",
        thread: {
          threadId,
          providerSessionId: "memory-session",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };
      const docsLayer = ProjectDocs.layer.pipe(
        Layer.provide(Sqlite.layerMemory),
        Layer.provide(ServerConfig.layerTest(base, base)),
      );
      yield* Effect.gen(function* () {
        const docs = yield* ProjectDocs.ProjectDocs;
        let failure: "typed" | "defect" | undefined;
        const testDocs = ProjectDocs.ProjectDocs.of({
          ...docs,
          appendAgentMemory: (...args) =>
            Effect.suspend(() =>
              failure === "defect"
                ? Effect.die("sensitive defect")
                : failure === "typed"
                  ? Effect.fail(
                      new ProjectDocs.ProjectDocsError({ reason: "git", cause: "private output" }),
                    )
                  : docs.appendAgentMemory(...args),
            ),
        });
        const server = McpHttpServer.layerMcpTransport(McpHttpServer.layerMemoryToolkit).pipe(
          Layer.provide(
            ServerSettings.layerTest({
              providerInstances: {
                [ProviderInstanceId.make("codex")]: { driver: "codex", enabled: true },
              },
            }),
          ),
          Layer.provide(
            // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Fix the authenticated principal; this test exercises MCP registration and real ProjectDocs, not credential issuance.
            Layer.mock(McpSessionRegistry.McpSessionRegistry)({
              resolve: () => Effect.succeed(scope),
            }),
          ),
          Layer.provide(
            // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Supply thread metadata without launching a provider; ProjectDocs and the HTTP/tool handler under test remain real.
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(shell),
            }),
          ),
        );
        yield* HttpRouter.serve(server, { disableListenLog: true, disableLogger: true }).pipe(
          Layer.build,
          Effect.provideService(ProjectDocs.ProjectDocs, testDocs),
        );
        const http = (yield* HttpClient.HttpClient).pipe(
          HttpClient.mapRequest(HttpClientRequest.bearerToken("memory-token")),
        );
        const rpc = Effect.fnUntraced(function* (method: string, params: Record<string, unknown>) {
          const response = yield* http.post("/mcp", {
            headers: {
              accept: "application/json, text/event-stream",
              "mcp-method": method,
              "mcp-protocol-version": "2026-07-28",
              ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
            },
            body: HttpBody.text(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method,
                params: {
                  ...params,
                  _meta: {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {},
                    "io.modelcontextprotocol/clientInfo": { name: "memory-test", version: "1.0" },
                  },
                },
              }),
              "application/json",
            ),
          });
          const json = yield* response.json;
          expect(response.status, JSON.stringify(json)).toBe(200);
          return json;
        });
        const listed = yield* rpc("tools/list", {});
        expect(listed).toMatchObject({
          result: {
            tools: [
              expect.objectContaining({
                name: "memory_append",
                description: expect.stringContaining("decision, trade-off, or non-obvious state"),
                inputSchema: expect.objectContaining({
                  type: "object",
                  required: ["kind", "title", "body"],
                  properties: expect.objectContaining({
                    kind: { type: "string", enum: ["decision", "note"] },
                    title: expect.objectContaining({ type: "string" }),
                    body: { type: "string" },
                    files: { type: "array", items: { type: "string" } },
                    commit: expect.objectContaining({ type: "boolean", default: true }),
                  }),
                }),
              }),
            ],
          },
        });
        const markdown = "# Why\n\n  Verbatim **markdown**.\n\n";
        const call = (args: Record<string, unknown>) =>
          rpc("tools/call", { name: "memory_append", arguments: args });
        const committed = yield* call({
          kind: "decision",
          title: "Keep drafts",
          body: markdown,
          files: ["src/a.ts"],
          commit: true,
        });
        expect(committed).toMatchObject({ result: { isError: false } });
        const files = (yield* docs.list(projectId)).filter((file) =>
          file.path.endsWith("-decision-keep-drafts.md"),
        );
        expect(files).toHaveLength(1);
        const file = files[0]!;
        expect(file.path).toBe("memory/2026-12-12-12345678-decision-keep-drafts.md");
        const text = yield* docs.read(projectId, file.path);
        expect(text).toContain('source: "agent"');
        expect(text).toContain(`thread: "${threadId}"`);
        expect(text).toContain('date: "2026-12-12T12:00:00.000+00:00"');
        expect(text).toContain('provider: "codex"');
        expect(text).toContain('model: "gpt-5"');
        expect(text).toContain('kind: "decision"');
        expect(text).toContain('title: "Keep drafts"');
        expect(text).toContain('files: ["src/a.ts"]');
        expect(text.endsWith(`---\n\n${markdown}`)).toBe(true);
        const log = yield* docs.log(projectId);
        expect(log[0]?.message).toBe("memory(decision): Keep drafts");
        expect(yield* docs.show(projectId, log[0]!.revision, file.path)).toBe(text);
        expect(JSON.stringify(committed)).toContain(file.path);
        expect(JSON.stringify(committed)).toContain(log[0]!.revision.slice(0, 8));
        const draft = yield* call({
          kind: "note",
          title: "Review me",
          body: markdown,
          commit: false,
        });
        expect(draft).toMatchObject({ result: { isError: false } });
        const draftFile = (yield* docs.list(projectId)).find((file) =>
          file.path.endsWith("-note-review-me.md"),
        )!;
        expect(draftFile.state).toBe("new");
        expect(yield* docs.log(projectId)).toHaveLength(log.length);
        expect(yield* docs.read(projectId, draftFile.path)).toContain(`---\n\n${markdown}`);
        const vcs = yield* VcsProcess.VcsProcess;
        const status = yield* vcs.run({
          operation: "test",
          command: "git",
          args: ["status", "--short", "--untracked-files=all"],
          cwd: `${base}/docs/${projectId}`,
        });
        yield* Console.log(
          `MCP docs repo: ${base}/docs/${projectId}\ngit status --short --untracked-files=all:\n${status.stdout}`,
        );
        yield* Console.log(`Committed ${file.path} at ${log[0]!.revision.slice(0, 8)}`);
        expect(status.stdout).toBe(`?? ${draftFile.path}\n`);
        const defaultCommit = yield* call({ kind: "note", title: "Default commit", body: "" });
        expect(defaultCommit).toMatchObject({ result: { isError: false } });
        expect((yield* docs.log(projectId))[0]?.message).toBe("memory(note): Default commit");
        expect(
          (yield* docs.list(projectId)).find((file) => file.path === draftFile.path)?.state,
        ).toBe("new");
        const invalid = yield* call({ kind: "decision", title: "Two\nlines", body: "bad" });
        expect(invalid).toMatchObject({ result: { isError: true } });
        for (const mode of ["typed", "defect"] as const) {
          failure = mode;
          const failed = yield* call({ kind: "note", title: "Failure", body: "" });
          expect(failed).toMatchObject({ result: { isError: true } });
          expect(JSON.stringify(failed)).not.toContain("sensitive defect");
          expect(JSON.stringify(failed)).not.toContain("private output");
        }
        failure = undefined;
        expect(yield* call({ kind: "note", title: "Still alive", body: "" })).toMatchObject({
          result: { isError: false },
        });
      }).pipe(Effect.provide(docsLayer));
    }),
  ).pipe(
    Effect.provide(
      Layer.mergeAll(NodeHttpServer.layerTest, VcsProcess.layer).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);

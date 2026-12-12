import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Console from "effect/Console";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as ProjectDocs from "./ProjectDocs.ts";

const evidenceRoot = process.env.T3_AGENT_MEMORY_EVIDENCE_DIR;

it.effect(
  "appends agent markdown without committing operator drafts or overwriting auto entries",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      if (evidenceRoot) yield* fs.makeDirectory(evidenceRoot, { recursive: true });
      const base = yield* evidenceRoot
        ? fs.makeTempDirectory({ directory: evidenceRoot, prefix: "agent-memory-" })
        : fs.makeTempDirectoryScoped();
      yield* Effect.gen(function* () {
        const docs = yield* ProjectDocs.ProjectDocs;
        const entry = {
          thread: "thread:12345678-1234",
          date: "2026-12-12T12:00:00+00:00",
          provider: "codex",
          model: "sol",
          kind: "decision" as const,
          title: "Keep drafts",
          files: ["src/a.ts"],
          body: "# Trade-off\n\n  Preserve **all** whitespace.\n\n",
        };
        const draft = yield* docs.appendAgentMemory("agent", entry, false);
        const expected = "memory/2026-12-12-12345678-decision-keep-drafts.md";
        assert.deepEqual(draft, { path: expected, revision: null });
        const text = yield* docs.read("agent", expected);
        assert.include(text, 'source: "agent"');
        assert.isTrue(text.endsWith(`---\n\n${entry.body}`));
        assert.lengthOf(yield* docs.log("agent"), 1);
        const vcs = yield* VcsProcess.VcsProcess;
        const git = (args: string[]) =>
          vcs.run({ operation: "test", command: "git", args, cwd: `${base}/docs/agent` });
        yield* git(["add", "--", expected]);
        yield* docs.appendMemory("agent", {
          ...entry,
          title: "decision keep drafts",
          run: "auto-run",
          status: "completed",
          duration: null,
          commits: [],
          changed: [],
          next: [],
        });
        assert.strictEqual(yield* docs.read("agent", expected), text);
        const auto = yield* docs.read(
          "agent",
          "memory/2026-12-12-12345678-decision-keep-drafts-2.md",
        );
        assert.include(auto, 'kind: "auto"');
        assert.include(auto, 'run: "auto-run"');
        const saved = yield* docs.appendAgentMemory("agent", entry);
        assert.strictEqual(saved.path, "memory/2026-12-12-12345678-decision-keep-drafts-3.md");
        assert.isString(saved.revision);
        assert.strictEqual((yield* docs.log("agent"))[0]?.message, "memory(decision): Keep drafts");
        assert.strictEqual(yield* docs.show("agent", saved.revision!, saved.path), text);
        const status = (yield* git(["status", "--short", "--untracked-files=all"])).stdout;
        yield* Console.log(`Agent memory git status:\n${status}`);
        yield* Console.log(
          `Collision preserved: ${expected}, memory/2026-12-12-12345678-decision-keep-drafts-2.md, ${saved.path}`,
        );
        assert.include(status, `A  ${expected}`);
        assert.notInclude(status, saved.path);
      }).pipe(
        Effect.provide(
          ProjectDocs.layer.pipe(
            Layer.provide(Sqlite.layerMemory),
            Layer.provide(ServerConfig.layerTest(base, base)),
          ),
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(VcsProcess.layer.pipe(Layer.provideMerge(NodeServices.layer))),
    ),
);

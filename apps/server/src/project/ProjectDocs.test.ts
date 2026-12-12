import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as ProjectDocs from "./ProjectDocs.ts";

it.effect("initializes an isolated Git repository with the five seeds exactly once", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* fs.makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      const docs = yield* ProjectDocs.ProjectDocs;
      yield* docs.init("project-one");
      assert.deepEqual(
        (yield* docs.list("project-one")).map((file) => file.path),
        ["AGENTS.md", "architecture.md", "conventions.md", "decisions/.gitkeep", "memory/.gitkeep"],
      );
      assert.strictEqual((yield* docs.log("project-one"))[0]?.message, "init: project docs");
      yield* docs.init("project-one");
      assert.lengthOf(yield* docs.log("project-one"), 1);
      assert.isFalse((yield* docs.status("project-one")).dirty);
      const vcs = yield* VcsProcess.VcsProcess;
      const retry = `${base}/docs/retry`;
      yield* fs.makeDirectory(retry, { recursive: true });
      yield* vcs.run({
        operation: "test",
        command: "git",
        args: ["init", "-b", "main"],
        cwd: retry,
      });
      yield* fs.writeFileString(`${retry}/AGENTS.md`, "Keep preexisting instructions");
      yield* docs.init("retry");
      assert.strictEqual(yield* docs.read("retry", "AGENTS.md"), "Keep preexisting instructions");
      assert.strictEqual((yield* docs.log("retry"))[0]?.message, "init: project docs");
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

it.effect(
  "preserves edits across ensure, commits history and restores the initial revision without losing dirty edits",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const base = yield* fs.makeTempDirectoryScoped();
      yield* Effect.gen(function* () {
        const docs = yield* ProjectDocs.ProjectDocs;
        yield* docs.init("history");
        const initial = (yield* docs.status("history")).head;
        const original = yield* docs.read("history", "AGENTS.md");
        yield* docs.write("history", "AGENTS.md", "Follow the project docs.\n");
        yield* docs.init("history");
        assert.strictEqual(yield* docs.read("history", "AGENTS.md"), "Follow the project docs.\n");
        assert.isTrue((yield* docs.status("history")).dirty);
        yield* docs.write("history", "memory/new.md", "New memory\n");
        const vcs = yield* VcsProcess.VcsProcess;
        yield* vcs.run({
          operation: "test",
          command: "git",
          args: ["add", "--", "memory/new.md"],
          cwd: `${base}/docs/history`,
        });
        const files = yield* docs.list("history");
        assert.strictEqual(files.find((file) => file.path === "AGENTS.md")?.state, "dirty");
        assert.strictEqual(files.find((file) => file.path === "memory/new.md")?.state, "new");
        assert.strictEqual(files.find((file) => file.path === "architecture.md")?.state, "synced");
        assert.strictEqual(
          files.find((file) => file.path === "architecture.md")?.revision,
          initial,
        );
        assert.isTrue((yield* Effect.exit(docs.checkout("history", initial)))._tag === "Failure");
        const revision = yield* docs.commit("history", "docs: project instructions");
        assert.isFalse((yield* docs.status("history")).dirty);
        assert.lengthOf(yield* docs.log("history"), 2);
        assert.strictEqual(
          yield* docs.show("history", revision, "AGENTS.md"),
          "Follow the project docs.\n",
        );
        assert.strictEqual(yield* docs.show("history", initial, "AGENTS.md"), original);
        yield* docs.checkout("history", initial);
        assert.strictEqual(yield* docs.read("history", "AGENTS.md"), original);
        yield* docs.checkout("history", "main");
        assert.strictEqual((yield* docs.status("history")).branch, "main");
        assert.strictEqual(yield* docs.read("history", "AGENTS.md"), "Follow the project docs.\n");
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

it.effect(
  "rejects traversal, Git internals, option injection, symlink escapes and credential URLs",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const base = yield* fs.makeTempDirectoryScoped();
      yield* Effect.gen(function* () {
        const docs = yield* ProjectDocs.ProjectDocs;
        yield* docs.init("secure");
        const memory = {
          run: "literal-prefix",
          thread: "thread:12345678-1234-1234-1234-123456789abc",
          title: "Fix",
          date: "2026-12-12T12:00:00+00:00",
          provider: "codex",
          model: "sol",
          status: "completed",
          duration: "1s",
          files: [],
          commits: [],
          changed: [],
          next: [],
        };
        yield* docs.appendMemory("secure", memory);
        yield* docs.appendMemory("secure", {
          ...memory,
          run: "hyphen-prefix",
          thread: "thread-foo",
        });
        assert.include(
          yield* docs.read("secure", "memory/2026-12-12-12345678-fix.md"),
          'thread: "thread:12345678-1234-1234-1234-123456789abc"',
        );
        assert.include(
          yield* docs.read("secure", "memory/2026-12-12-thread-f-fix.md"),
          'thread: "thread-foo"',
        );
        for (const file of [
          "../escape",
          ".git/config",
          "/etc/passwd",
          "memory/../../escape",
          "foo\\bar",
          "./AGENTS.md",
        ]) {
          assert.strictEqual(
            (yield* Effect.exit(docs.write("secure", file, "bad")))._tag,
            "Failure",
          );
          assert.strictEqual((yield* Effect.exit(docs.read("secure", file)))._tag, "Failure");
        }
        assert.strictEqual((yield* Effect.exit(docs.init("../escape")))._tag, "Failure");
        yield* fs.symlink(base, `${base}/docs/secure/link`);
        assert.strictEqual(
          (yield* Effect.exit(docs.write("secure", "link/escape", "bad")))._tag,
          "Failure",
        );
        assert.strictEqual(
          (yield* Effect.exit(docs.show("secure", "--output=/tmp/escape", "AGENTS.md")))._tag,
          "Failure",
        );
        yield* fs.symlink(`${base}/outside.md`, `${base}/docs/secure/dangling.md`);
        assert.strictEqual(
          (yield* Effect.exit(docs.write("secure", "dangling.md", "bad")))._tag,
          "Failure",
        );
        assert.isFalse(yield* fs.exists(`${base}/outside.md`));
        for (const url of [
          "https://user:secret@example.com/repo",
          "https://example.com/repo?token=secret",
          "ext::sh -c evil",
          "-bad",
        ]) {
          assert.strictEqual((yield* Effect.exit(docs.setRemote("secure", url)))._tag, "Failure");
        }
        assert.strictEqual((yield* Effect.exit(docs.read("secure", "absent.md")))._tag, "Failure");
      }).pipe(
        Effect.provide(
          ProjectDocs.layer.pipe(
            Layer.provide(Sqlite.layerMemory),
            Layer.provide(ServerConfig.layerTest(base, base)),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("synchronizes a local bare remote and persists metadata across service restart", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* fs.makeTempDirectoryScoped();
    const remote = `${base}/remote.git`;
    const vcs = yield* VcsProcess.VcsProcess;
    yield* vcs.run({
      operation: "test",
      command: "git",
      args: ["init", "--bare", "-b", "main", remote],
      cwd: base,
    });
    const persistence = Sqlite.layerConfig;
    const run = <A, E>(body: (docs: ProjectDocs.ProjectDocs["Service"]) => Effect.Effect<A, E>) =>
      Effect.flatMap(ProjectDocs.ProjectDocs, body).pipe(
        Effect.provide(
          ProjectDocs.layer.pipe(
            Layer.provide(persistence),
            Layer.provide(ServerConfig.layerTest(base, base)),
          ),
        ),
      );
    yield* run((docs) =>
      Effect.gen(function* () {
        yield* docs.init("remote");
        yield* docs.setRemote("remote", remote);
        yield* docs.sync("remote", "push");
        assert.strictEqual((yield* docs.status("remote")).state, "synced");
      }),
    );
    yield* run((docs) =>
      Effect.gen(function* () {
        assert.strictEqual((yield* docs.status("remote")).remoteUrl, remote);
        assert.isNotNull((yield* docs.status("remote")).lastSync);
        yield* docs.sync("remote", "pull");
        yield* docs.setRemote("remote", null);
        assert.isNull((yield* docs.status("remote")).remoteUrl);
        assert.strictEqual((yield* Effect.exit(docs.sync("remote", "push")))._tag, "Failure");
      }),
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(VcsProcess.layer.pipe(Layer.provideMerge(NodeServices.layer))),
  ),
);

it.effect(
  "delivers only the three instruction files, skips missing files and contains store failures",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const base = yield* fs.makeTempDirectoryScoped();
      yield* Effect.gen(function* () {
        const docs = yield* ProjectDocs.ProjectDocs;
        yield* docs.write("prompt", "AGENTS.md", "Use the docs sentinel");
        yield* docs.write("prompt", "memory/private.md", "Never inject this");
        yield* fs.remove(`${base}/docs/prompt/conventions.md`);
        const context = yield* docs.promptContext("prompt");
        assert.lengthOf(context, 2);
        assert.include(context[0]!.text, "Use the docs sentinel");
        assert.include(context[0]!.text, "AGENTS.md");
        assert.include(context[0]!.text, "prompt");
        assert.notInclude(context.map((entry) => entry.text).join("\n"), "Never inject this");
        yield* fs.symlink(base, `${base}/docs/broken`);
        assert.deepEqual(yield* docs.promptContext("broken"), []);
      }).pipe(
        Effect.provide(
          ProjectDocs.layer.pipe(
            Layer.provide(Sqlite.layerMemory),
            Layer.provide(ServerConfig.layerTest(base, base)),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("atomically allocates memory suffixes and deduplicates run delivery across restart", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* fs.makeTempDirectoryScoped();
    const vcs = yield* VcsProcess.VcsProcess;
    const entry = {
      run: "run-1",
      thread: "abcdefgh-thread",
      title: "Fix cache",
      date: "2026-12-12T12:00:00+00:00",
      provider: "codex",
      model: "sol",
      status: "completed",
      duration: "1m 5s",
      files: ["src/cache.ts"],
      commits: [],
      changed: ["Fixed cache"],
      next: [],
    };
    const persistence = Sqlite.layerConfig;
    const run = <A, E>(body: (docs: ProjectDocs.ProjectDocs["Service"]) => Effect.Effect<A, E>) =>
      Effect.flatMap(ProjectDocs.ProjectDocs, body).pipe(
        Effect.provide(
          ProjectDocs.layer.pipe(
            Layer.provide(persistence),
            Layer.provide(ServerConfig.layerTest(base, base)),
          ),
        ),
      );
    yield* run((docs) =>
      Effect.gen(function* () {
        yield* docs.write("memory", "draft.md", "Operator draft\n");
        yield* docs.write("memory", "architecture.md", "Staged operator edit\n");
        const git = (args: ReadonlyArray<string>) =>
          vcs.run({ operation: "test", command: "git", args, cwd: `${base}/docs/memory` });
        yield* git(["add", "--", "architecture.md"]);
        const indexBefore = (yield* git(["diff", "--cached", "--binary"])).stdout;
        yield* Effect.all(
          [
            docs.appendMemory("memory", entry),
            docs.appendMemory("memory", { ...entry, run: "run-2" }),
          ],
          { concurrency: "unbounded" },
        );
        assert.deepEqual(
          (yield* docs.list("memory"))
            .filter((file) => file.path.endsWith(".md") && file.path.startsWith("memory/"))
            .map((file) => file.path),
          ["memory/2026-12-12-abcdefgh-fix-cache-2.md", "memory/2026-12-12-abcdefgh-fix-cache.md"],
        );
        assert.strictEqual((yield* git(["diff", "--cached", "--binary"])).stdout, indexBefore);
        assert.strictEqual(yield* docs.read("memory", "draft.md"), "Operator draft\n");
        assert.strictEqual(
          yield* docs.show("memory", "HEAD", "architecture.md"),
          "# Architecture\n",
        );
        assert.strictEqual(
          (yield* Effect.exit(docs.show("memory", "HEAD", "draft.md")))._tag,
          "Failure",
        );
        assert.lengthOf(yield* docs.log("memory"), 3);
        assert.strictEqual(
          (yield* docs.log("memory"))[0]?.message,
          "memory: Fix cache (2026-12-12)",
        );
      }),
    );
    yield* run((docs) =>
      Effect.gen(function* () {
        yield* docs.appendMemory("memory", {
          ...entry,
          title: "Renamed title",
          date: "2026-12-13T12:00:00+00:00",
        });
        assert.lengthOf(yield* docs.log("memory"), 3);
        assert.include(
          yield* docs.read("memory", "memory/2026-12-12-abcdefgh-fix-cache.md"),
          "Fixed cache",
        );
      }),
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(VcsProcess.layer.pipe(Layer.provideMerge(NodeServices.layer))),
  ),
);

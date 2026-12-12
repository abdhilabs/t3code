import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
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

it.effect("injects the newest three memory entries within the default character budget", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* fs.makeTempDirectoryScoped();
    const opened: Array<string> = [];
    yield* Effect.gen(function* () {
      const docs = yield* ProjectDocs.ProjectDocs;
      for (const day of [1, 5, 2, 4, 3]) {
        yield* docs.write(
          "recent",
          `memory/2026-12-0${day}-entry.md`,
          `---\ndate: "2026-12-0${day}T12:00:00Z"\nkind: "note"\ntitle: "Entry ${day}"\nsource: "agent"\n---\n\nBody ${day}\n`,
        );
      }
      yield* docs.write("recent", "decisions/2026-12-09.md", "Not memory");
      const context = yield* docs.promptContext("recent");
      const memory = context.find((entry) => entry.key.endsWith(":memory"));
      assert.isDefined(memory);
      assert.isAtMost(memory!.text.length, 4000);
      assert.deepEqual(
        [...memory!.text.matchAll(/Body (\d)/g)].map((match) => match[1]),
        ["5", "4", "3"],
      );
      assert.include(memory!.text, "Entry 5");
      assert.include(memory!.text, "2026-12-05T12:00:00Z");
      assert.include(memory!.text, "note");
      assert.notInclude(memory!.text, "Not memory");
      assert.deepEqual(
        opened.map((file) => file.slice(file.lastIndexOf("/") + 1)),
        ["2026-12-05-entry.md", "2026-12-04-entry.md", "2026-12-03-entry.md"],
      );
      yield* Console.log(
        `Readback evidence: ${memory!.text.length}/4000 characters; order 5,4,3`,
      ).pipe(Effect.provideService(Console.Console, globalThis.console));
      for (const [name, hour] of [
        ["a", 18],
        ["z", 10],
        ["m", 14],
        ["b", 16],
      ] as const) {
        const file = `memory/2026-12-06-${name}.md`;
        yield* docs.write(
          "recent",
          file,
          `---\ndate: "2026-12-06"\nkind: "auto"\n---\nSame-day ${name}`,
        );
        const date = DateTime.toDateUtc(DateTime.makeUnsafe(`2026-12-06T${hour}:00:00Z`));
        yield* fs.utimes(`${base}/docs/recent/${file}`, date, date);
      }
      const sameDay = (yield* docs.promptContext("recent")).find((entry) =>
        entry.key.endsWith(":memory"),
      )!;
      assert.deepEqual(
        [...sameDay.text.matchAll(/Same-day (\w)/g)].map((match) => match[1]),
        ["a", "b", "m"],
      );
    }).pipe(
      Effect.provide(
        ProjectDocs.layer.pipe(
          Layer.provide(Sqlite.layerMemory),
          Layer.provide(ServerConfig.layerTest(base, base)),
          Layer.provide(
            Layer.succeed(FileSystem.FileSystem, {
              ...fs,
              stream: (file, options) => {
                opened.push(file);
                return fs.stream(file, options);
              },
            }),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("disables memory readback and omits missing memory stores", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* fs.makeTempDirectoryScoped();
    const problems: Array<string> = [];
    const logger = Logger.make(({ logLevel }) => {
      if (logLevel === "Warn" || logLevel === "Error") problems.push(logLevel);
    });
    yield* Effect.gen(function* () {
      const docs = yield* ProjectDocs.ProjectDocs;
      assert.lengthOf(yield* docs.promptContext("missing"), 3);
      yield* docs.write(
        "off",
        "memory/2026-12-05-entry.md",
        '---\ndate: "2026-12-05"\nkind: "auto"\n---\nSecret body',
      );
      assert.lengthOf(yield* docs.promptContext("off", { memoryReadbackCount: 0 }), 3);
      yield* fs.remove(`${base}/docs/off/memory`, { recursive: true });
      assert.lengthOf(yield* docs.promptContext("off"), 3);
      assert.deepEqual(problems, []);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          ProjectDocs.layer.pipe(
            Layer.provide(Sqlite.layerMemory),
            Layer.provide(ServerConfig.layerTest(base, base)),
          ),
          Logger.layer([logger]),
          Layer.succeed(References.MinimumLogLevel, "Info"),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("truncates only memory bodies, preserves labels and respects a configured budget", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* fs.makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      const docs = yield* ProjectDocs.ProjectDocs;
      yield* docs.write(
        "huge",
        "memory/2026-12-05-entry.md",
        `---\ndate: "2026-12-05"\nkind: "decision"\ntitle: "Complete title"\nsource: "agent"\n---\n${"long body ".repeat(10000)}`,
      );
      const context = yield* docs.promptContext("huge", {
        memoryReadbackCount: 1,
        memoryReadbackCharBudget: 512,
      });
      const memory = context.find((entry) => entry.key.endsWith(":memory"))!;
      assert.isDefined(memory);
      assert.isAtMost(memory.text.length, 512);
      assert.include(memory.text, "… (truncated)");
      assert.include(memory.text, "Title: Complete title\n");
      assert.include(memory.text, "Date: 2026-12-05\nKind: decision\n");
      assert.notInclude(memory.text, "---");
      assert.isTrue(memory.text.endsWith("</memory-entry>\n</project-memory>"));
      assert.lengthOf(yield* docs.promptContext("huge", { memoryReadbackCharBudget: 1 }), 3);
      yield* Console.log(
        `Truncation evidence: ${memory.text.length}/512 characters; complete metadata; explicit marker`,
      ).pipe(Effect.provideService(Console.Console, globalThis.console));
      for (const day of [6, 7]) {
        yield* docs.write(
          "huge",
          `memory/2026-12-0${day}-entry.md`,
          `---\ndate: "2026-12-0${day}"\nkind: "auto"\n---\n${"body ".repeat(10000)}`,
        );
      }
      const shared = (yield* docs.promptContext("huge")).find((entry) =>
        entry.key.endsWith(":memory"),
      )!;
      assert.isAtMost(shared.text.length, 4000);
      assert.lengthOf([...shared.text.matchAll(/<memory-entry /g)], 3);
      assert.lengthOf([...shared.text.matchAll(/… \(truncated\)/g)], 3);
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

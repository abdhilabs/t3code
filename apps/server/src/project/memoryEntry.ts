// oxlint-disable-next-line effecttsgo/node-builtin-import -- Filename handles need synchronous, stable SHA-256 without adding service requirements.
import * as NodeCrypto from "node:crypto";

export interface MemoryEntry {
  readonly run: string;
  readonly thread: string;
  readonly title: string;
  readonly date: string;
  readonly provider: string;
  readonly model: string;
  readonly status: string;
  readonly duration: string | null;
  readonly files: ReadonlyArray<string>;
  readonly commits: ReadonlyArray<string>;
  readonly changed: ReadonlyArray<string>;
  readonly next: ReadonlyArray<string>;
}

export interface AgentMemoryEntry {
  readonly thread: string;
  readonly date: string;
  readonly provider: string;
  readonly model: string;
  readonly kind: "decision" | "note";
  readonly title: string;
  readonly files: ReadonlyArray<string>;
  readonly body: string;
}

export const memorySlug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 64)
    .replace(/^-+|-+$/g, "") || "run";

export const memoryThreadPrefix = (thread: string) => {
  const remainder = thread.slice(thread.lastIndexOf(":") + 1);
  const prefix = remainder.slice(0, 8).replace(/[^A-Za-z0-9_-]/g, "");
  return remainder.length >= 8 && prefix.length >= 4
    ? prefix
    : `h${NodeCrypto.createHash("sha256").update(thread).digest("hex").slice(0, 8)}`;
};

const line = (value: string) => value.replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, " ").trim();

export function serializeMemory(entry: MemoryEntry): string {
  const { run, changed, next, title: _title, duration, ...metadata } = entry;
  return [
    "---",
    ...Object.entries({
      run,
      ...metadata,
      duration: duration === null ? "unknown" : duration === "0" ? "0ms" : duration,
      kind: "auto",
      tests: { ran: null, failed: null },
    }).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
    "---",
    "",
    "Changed:",
    ...(changed.length ? changed.map((text) => `- ${line(text)}`) : ["- No changes recorded."]),
    ...(next.length ? ["", "Next:", ...next.map((text) => `- ${line(text)}`)] : []),
    "",
  ].join("\n");
}

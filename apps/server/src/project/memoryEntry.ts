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

export const memorySlug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 64)
    .replace(/^-+|-+$/g, "") || "run";

// Colons in real thread IDs cannot be literal Windows filename characters.
export const memoryThreadPrefix = (thread: string) =>
  encodeURIComponent(thread.slice(0, 8)).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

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

#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot offline catalog check uses GT's synchronous CLI.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { stableBrandCatalog } from "../packages/client-runtime/src/brandCatalog.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const write = process.argv.includes("--write");
const args = process.argv.slice(2).filter((arg) => arg !== "--write");
const requested = args[0];
if (
  args.length > 1 ||
  (requested !== undefined && !["web", "mobile", "desktop"].includes(requested))
) {
  console.error("Usage: i18n-check.ts [--write] [web|mobile|desktop]");
  process.exit(1);
}
const apps = requested ? [requested] : ["web", "mobile", "desktop"];
const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "tricode-i18n-"));
let failed = false;
try {
  for (const app of apps) {
    const cwd = NodePath.join(root, "apps", app);
    const config = JSON.parse(NodeFS.readFileSync(NodePath.join(cwd, "gt.config.json"), "utf8"));
    const locales: string[] = [config.defaultLocale, ...config.locales];
    const output = NodePath.join(scratch, `${app}-[locale].json`);
    const configPath = NodePath.join(scratch, `${app}.config.json`);
    NodeFS.writeFileSync(
      configPath,
      JSON.stringify({ ...config, locales: [], files: { gt: { ...config.files.gt, output } } }),
    );
    const gt = NodeChildProcess.spawnSync(
      process.execPath,
      ["node_modules/gt/bin/main.js", "generate", "--config", configPath],
      { cwd, encoding: "utf8" },
    );
    if (gt.status !== 0) {
      failed = true;
      console.error(`${app}: source extraction failed\n${gt.stdout}${gt.stderr}`);
      continue;
    }
    const expected = stableBrandCatalog(
      JSON.parse(NodeFS.readFileSync(output.replace("[locale]", config.defaultLocale), "utf8")),
    );
    // This pre-existing unused web key must survive the owner-requested values-only rebrand.
    if (app === "web") expected["b83f5703f97a76a1"] = "server";
    const keys = Object.keys(expected).sort();
    for (const locale of locales) {
      const file = NodePath.join(cwd, config.files.gt.output.replace("[locale]", locale));
      const actual = JSON.parse(NodeFS.readFileSync(file, "utf8"));
      if (write) {
        const next =
          locale === config.defaultLocale
            ? expected
            : Object.fromEntries(
                Object.entries(expected).map(([key, value]) => [key, actual[key] ?? value]),
              );
        NodeFS.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
      } else if (
        !NodeUtil.isDeepStrictEqual(Object.keys(actual).sort(), keys) ||
        (locale === config.defaultLocale && !NodeUtil.isDeepStrictEqual(actual, expected))
      ) {
        failed = true;
        console.error(`${app}/${locale}: catalog differs from source with stable branding keys.`);
      }
    }
  }
} finally {
  NodeFS.rmSync(scratch, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
else
  console.log(
    `i18n catalogs ${write ? "generated" : "match source"} with stable keys in ${apps.join(", ")}.`,
  );

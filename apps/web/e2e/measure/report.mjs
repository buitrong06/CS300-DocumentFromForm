/**
 * Statement, function and branch coverage of the unit tests and of the system tests (this folder's
 * README section says how to record them). Prints two tables per level: every file, and without the
 * developer-only scripts below. Run with `npm run e2e:coverage`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// These three come with @vitest/coverage-v8 and vite.
import * as istanbul from "@vitest/istanbul-lib-coverage";
import { convert } from "ast-v8-to-istanbul";
import { parseAst } from "vite";

const WEB = path.resolve(import.meta.dirname, "../..");
const API = path.resolve(WEB, "../api");
const OUT = path.join(WEB, "coverage");
const PYTHON =
  process.env.E2E_PYTHON ??
  path.join(API, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
/** Commands a developer runs by hand; no user can reach them through the app. */
const DEV_SCRIPTS = [
  "app/core/demo_seed.py",
  "app/core/reset_dev.py",
  "app/core/sample_presets.py",
  "app/core/seed.py",
  "app/modules/templates/import_legacy.py",
];
const slash = (file) => file.replaceAll("\\", "/");

/** [covered, total] of statements, functions and branches per backend file. */
function backend(dataFiles, name) {
  const data = path.join(OUT, `${name}.coverage`);
  const json = path.join(OUT, `${name}-api.json`);
  const run = (...args) => execFileSync(PYTHON, ["-m", "coverage", ...args], { cwd: API });
  run("combine", "--keep", `--data-file=${data}`, ...dataFiles);
  run("json", `--data-file=${data}`, "-o", json);
  return Object.entries(JSON.parse(readFileSync(json, "utf8")).files).map(([file, item]) => {
    const functions = Object.entries(item.functions).filter(([key]) => key);
    const { summary } = item;
    return [
      slash(file),
      [summary.covered_lines, summary.num_statements],
      [functions.filter(([, one]) => one.executed_lines.length).length, functions.length],
      [summary.covered_branches, summary.num_branches],
    ];
  });
}

const frontendRow = (file, coverage) => {
  const { statements, functions, branches } = coverage.toSummary().data;
  const row = [statements, functions, branches].map((item) => [item.covered, item.total]);
  return [slash(path.relative(WEB, file)), ...row];
};

/** Browser recordings mapped back to TypeScript; `files` also lists what no page ever loaded. */
async function browserCoverage(files) {
  const folder = path.join(OUT, "system");
  // The sign-in suite (playwright.auth.config.ts) may record into its own folder.
  const recordings = [folder, path.join(OUT, "system-auth")]
    .filter(existsSync)
    .flatMap((dir) =>
      readdirSync(dir)
        .filter((name) => name.startsWith("web-"))
        .map((name) => JSON.parse(readFileSync(path.join(dir, name), "utf8"))),
    );
  const sourceOf = (entry) => decodeURIComponent(new URL(entry.url).pathname).slice(1);
  // V8 sometimes omits the text of a script; another page loaded the same one.
  const texts = new Map(
    recordings.flat().flatMap((entry) => (entry.source ? [[sourceOf(entry), entry.source]] : [])),
  );
  const map = istanbul.createCoverageMap({});
  const asts = new Map();
  for (const entry of recordings.flat()) {
    const name = sourceOf(entry);
    const file = path.join(WEB, name);
    const code = entry.source ?? texts.get(name);
    if (!files.has(file)) continue;
    if (!code) throw new Error(`No source recorded for ${name}`);
    const inline = code.match(/\/\/# sourceMappingURL=data:application\/json;base64,(\S+)\s*$/);
    if (!inline) throw new Error(`No source map in ${name}`);
    if (!asts.has(code)) asts.set(code, parseAst(code));
    const sourceMap = JSON.parse(Buffer.from(inline[1], "base64").toString());
    const converted = await convert({
      ast: asts.get(code),
      code,
      sourceMap: { ...sourceMap, sources: [path.basename(name)] },
      coverage: { url: pathToFileURL(file).href, functions: entry.functions },
    });
    for (const item of Object.values(converted)) map.merge({ [file]: { ...item, path: file } });
  }
  return map;
}

const zero = (counts) =>
  Object.fromEntries(
    Object.entries(counts).map(([key, value]) => [key, Array.isArray(value) ? value.map(() => 0) : 0]),
  );

function print(title, rows) {
  const group = (file) => {
    const [root, area, feature] = file.split("/");
    return /^(modules|features)$/.test(area) ? `${root}/${feature}` : `${root}/${area}`;
  };
  const totals = new Map();
  const add = (key, row) => {
    const sum = totals.get(key) ?? [[0, 0], [0, 0], [0, 0]];
    row.forEach(([covered, total], index) => {
      sum[index][0] += covered;
      sum[index][1] += total;
    });
    totals.set(key, sum);
  };
  for (const [file, ...row] of rows) {
    add(group(file), row);
    add(file.startsWith("app/") ? "BACKEND" : "FRONTEND", row);
    add("COMBINED", row);
  }
  const cell = ([covered, total]) =>
    `${total ? ((100 * covered) / total).toFixed(1) : "-"}% (${covered}/${total})`.padStart(22);
  console.log(`\n${title.padEnd(30)}${["statement", "function", "branch"].map((x) => x.padStart(22)).join("")}`);
  const isTotal = (key) => key === key.toUpperCase();
  const keys = [...totals.keys()].sort((a, b) => isTotal(a) - isTotal(b) || a.localeCompare(b));
  for (const key of keys) console.log(key.padEnd(30) + totals.get(key).map(cell).join(""));
}

const unitWeb = JSON.parse(readFileSync(path.join(OUT, "unit/coverage-final.json"), "utf8"));
const files = new Map(Object.values(unitWeb).map((item) => [path.normalize(item.path), item]));
const levels = {};
if (existsSync(path.join(API, ".coverage"))) {
  levels.UNIT = [
    ...backend([path.join(API, ".coverage")], "unit"),
    ...[...files].map(([file, item]) => frontendRow(file, istanbul.createFileCoverage(item))),
  ];
}
const recorded = path.join(OUT, "system");
if (existsSync(recorded)) {
  const map = await browserCoverage(files);
  const loaded = new Set(map.files());
  const servers = readdirSync(recorded).filter((name) => name.startsWith("api."));
  levels.SYSTEM = [
    ...backend(servers.map((name) => path.join(recorded, name)), "system"),
    ...[...files].map(([file, item]) =>
      frontendRow(
        file,
        loaded.has(file)
          ? map.fileCoverageFor(file)
          : istanbul.createFileCoverage({ ...item, s: zero(item.s), f: zero(item.f), b: zero(item.b) }),
      ),
    ),
  ];
}
for (const [level, rows] of Object.entries(levels)) {
  print(`${level}: every file`, rows);
  print(
    `${level}: no dev scripts`,
    rows.filter(([file]) => !DEV_SCRIPTS.includes(file)),
  );
  if (process.argv.includes("--missing")) {
    const missing = rows.map(([file, [covered, total]]) => [total - covered, file]);
    for (const [count, file] of missing.sort((a, b) => b[0] - a[0]).slice(0, 40)) {
      console.log(String(count).padStart(5), file);
    }
  }
}

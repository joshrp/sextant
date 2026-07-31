/**
 * Solver performance harness.
 *
 * Usage:
 *   npx tsx app/factory/solver/solver.perf.ts [options]
 *
 * Options:
 *   --fixture <name,...>    Comma-separated fixture names to run (default: all)
 *   --method  <name,...>    Comma-separated scoring methods (default: infra,inputs,footprint,outputs)
 *   --iterations <n>        Number of timed iterations per configuration (default: 10)
 *   --warmup <n>            Warmup iterations before timing (default: 3)
 *   --quiet                 Suppress HiGHS / store log output during bench runs
 *
 * Example:
 *   npx tsx app/factory/solver/solver.perf.ts --fixture nuclear-T2 --iterations 20
 */

import "fake-indexeddb/auto";

import { fixtures, getTestStoreRunner } from "../fixtures";
import { createGraphModel, solve } from "./solver";
import { DEFAULT_ZONE_MODIFIERS } from "~/context/zoneModifiers";
import type { GraphScoringMethod } from "./types";
import type { CustomNodeType } from "../graph/nodeTypes";
import type { CustomEdgeType } from "../graph/edges";
import type { FactoryGoal, ManifoldOptions } from "./types";
import type { ZoneModifiers } from "~/context/zoneModifiers";

// ─── CLI argument parsing ────────────────────────────────────────────────────

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : undefined;
}

/** Parse a non-negative integer flag, failing loudly rather than silently benching NaN times. */
function parseCount(flag: string, fallback: number, min: number): number {
  const raw = parseArg(flag);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) {
    console.error(`${flag} must be an integer >= ${min}, got "${raw}"`);
    process.exit(1);
  }
  return n;
}

const ALL_METHODS: GraphScoringMethod[] = ["infra", "inputs", "footprint", "outputs"];

const argFixtures = parseArg("--fixture")?.split(",").map(s => s.trim());
const argMethods = parseArg("--method")?.split(",").map(s => s.trim());
const ITERATIONS = parseCount("--iterations", 10, 1);
const WARMUP = parseCount("--warmup", 3, 0);
const QUIET = process.argv.includes("--quiet");

const selectedFixtureNames = argFixtures ?? Object.keys(fixtures);

const unknownFixtures = selectedFixtureNames.filter(name => !(name in fixtures));
if (unknownFixtures.length > 0) {
  console.error(
    `Unknown fixture(s): ${unknownFixtures.join(", ")}. Available: ${Object.keys(fixtures).join(", ")}`
  );
  process.exit(1);
}

// Validate methods up front — an unrecognised name would otherwise be passed
// straight to solve() and silently produce meaningless numbers.
const unknownMethods = argMethods?.filter(m => !ALL_METHODS.includes(m as GraphScoringMethod)) ?? [];
if (unknownMethods.length > 0) {
  console.error(
    `Unknown scoring method(s): ${unknownMethods.join(", ")}. Available: ${ALL_METHODS.join(", ")}`
  );
  process.exit(1);
}
const selectedMethods = (argMethods as GraphScoringMethod[] | undefined) ?? ALL_METHODS;

// ─── Stats helpers ───────────────────────────────────────────────────────────

function stats(samples: number[]): { min: number; avg: number; max: number; std: number } {
  const min = Math.min(...samples);
  const max = Math.max(...samples);
  const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
  const variance = samples.reduce((a, b) => a + (b - avg) ** 2, 0) / samples.length;
  return { min, avg, max, std: Math.sqrt(variance) };
}

function fmt(ms: number): string {
  return ms.toFixed(1).padStart(7) + "ms";
}

// ─── Table renderer ──────────────────────────────────────────────────────────

interface Row {
  label: string;
  build: ReturnType<typeof stats>;
  solve: ReturnType<typeof stats>;
}

function printTable(fixtureName: string, rows: Row[]): void {
  const COL_LABEL = 24;
  const COL_STAT = 9;

  const header =
    `  ${"Method".padEnd(COL_LABEL)}${"Min".padStart(COL_STAT)}${"Avg".padStart(COL_STAT)}${"Max".padStart(COL_STAT)}${"Std".padStart(COL_STAT)}`;

  const divider = "  " + "─".repeat(COL_LABEL + COL_STAT * 4);

  console.log(`\nFixture: ${fixtureName}`);
  for (const phase of ["build", "solve"] as const) {
    console.log(`  ── ${phase} ──`);
    console.log(header);
    console.log(divider);
    for (const row of rows) {
      const s = row[phase];
      const line =
        "  " +
        row.label.padEnd(COL_LABEL) +
        fmt(s.min) +
        fmt(s.avg) +
        fmt(s.max) +
        fmt(s.std);
      console.log(line);
    }
    console.log();
  }
}

// ─── Fixture loader ──────────────────────────────────────────────────────────

interface BenchInputs {
  nodes: CustomNodeType[];
  edges: CustomEdgeType[];
  goals: FactoryGoal[];
  manifoldOptions: ManifoldOptions[];
  zoneModifiers: ZoneModifiers;
}

async function loadFixture(name: string): Promise<BenchInputs> {
  const fixture = fixtures[name];
  if (!fixture) throw new Error(`Unknown fixture: "${name}". Available: ${Object.keys(fixtures).join(", ")}`);

  const [store, prom] = await getTestStoreRunner(`perf-${name}`, fixture);
  await prom;

  const state = store.Graph.getState();
  return {
    nodes: state.nodes,
    edges: state.edges,
    goals: state.goals,
    manifoldOptions: state.manifoldOptions ?? [],
    zoneModifiers: fixture.zoneModifiers ?? DEFAULT_ZONE_MODIFIERS,
  };
}

// ─── Console suppression helpers ────────────────────────────────────────────

function suppressConsole() {
  const noop = () => {};
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  console.log = noop;
  console.warn = noop;
  console.error = noop;
  return () => {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
  };
}

// ─── Benchmark runner ────────────────────────────────────────────────────────

async function benchFixture(name: string, inputs: BenchInputs): Promise<void> {
  const rows: Row[] = [];

  for (const method of selectedMethods) {
    const buildSamples: number[] = [];
    const solveSamples: number[] = [];

    const totalIterations = WARMUP + ITERATIONS;
    const restore = QUIET ? suppressConsole() : null;

    // finally, so that a throw mid-bench doesn't leave console muted and hide
    // the stack trace that main()'s catch would otherwise print.
    try {
      for (let i = 0; i < totalIterations; i++) {
        const t0 = performance.now();
        const graph = createGraphModel(inputs.nodes, inputs.edges, inputs.zoneModifiers);
        const t1 = performance.now();

        await solve(graph, inputs.goals, inputs.manifoldOptions, method, false);
        const t2 = performance.now();

        if (i >= WARMUP) {
          buildSamples.push(t1 - t0);
          solveSamples.push(t2 - t1);
        }
      }
    } finally {
      restore?.();
    }

    rows.push({
      label: method,
      build: stats(buildSamples),
      solve: stats(solveSamples),
    });
  }

  printTable(name, rows);
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(
    `Solver perf: ${selectedFixtureNames.length} fixture(s) × ${selectedMethods.length} method(s), ` +
    `${WARMUP} warmup + ${ITERATIONS} timed iterations`
  );

  for (const name of selectedFixtureNames) {
    process.stdout.write(`Loading fixture "${name}"... `);
    const restore = QUIET ? suppressConsole() : null;
    let inputs: BenchInputs;
    try {
      inputs = await loadFixture(name);
    } finally {
      restore?.();
    }
    process.stdout.write("done\n");

    await benchFixture(name, inputs);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

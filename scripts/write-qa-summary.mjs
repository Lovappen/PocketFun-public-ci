#!/usr/bin/env node
/**
 * Generates a strictly sanitized Markdown QA Gate summary for `$GITHUB_STEP_SUMMARY`
 * from an assembled Dashboard `data/overview.json`.
 *
 * Outputs ONLY numeric counts, percentages, grade letters (A/B/C/D), module IDs,
 * and sanitized state keys — never private source paths, URLs, tokens, or logs.
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SAFE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function cleanId(val) {
  const s = String(val ?? "");
  return SAFE_ID_RE.test(s) ? s : "unknown";
}

export function formatQaStepSummary(overview) {
  const s = overview?.summary || {};
  const q = overview?.qaGate || {};
  const gb = q.gradeBreakdown || { A: 0, B: 0, C: 0, D: 0 };
  const visualRate = typeof q.visualQaPassRate === "number" ? `${q.visualQaPassRate}%` : "N/A (0 audited)";

  const lines = [
    "## PocketFun Acceptance QA Gate Summary",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Overall Readiness Grade | **${q.readinessGrade || "D"}** |`,
    `| Page Alignment (PocketFun / FunApp) | ${s.totalPocketFunPages ?? 0} / ${s.totalFunAppPages ?? 0} (${q.pageAlignmentPct ?? 0}%) |`,
    `| State Screenshot Coverage | ${s.totalCapturedStates ?? 0} / ${s.totalRequiredStates ?? 0} (${q.stateCoveragePct ?? 0}%) |`,
    `| P0 State Coverage | ${q.p0CapturedCount ?? 0} / ${q.p0RequiredCount ?? 0} (${q.p0CoveragePct ?? 0}%, missing ${q.missingP0Count ?? 0}) |`,
    `| Visual QA Pass Rate | ${visualRate} (${q.passedScenes ?? 0} / ${q.auditedScenes ?? 0} scenes) |`,
    `| Visual Defects (Edge Bleed / Dirty Text / Narrow Overflow) | ${q.edgeBleedCount ?? 0} / ${q.dirtyTextCount ?? 0} / ${q.narrowOverflowCount ?? 0} |`,
    `| Module Grade Distribution (A / B / C / D) | ${gb.A ?? 0} / ${gb.B ?? 0} / ${gb.C ?? 0} / ${gb.D ?? 0} |`,
    "",
  ];

  const missingP0 = Array.isArray(q.missingP0Report) ? q.missingP0Report : [];
  if (missingP0.length === 0) {
    lines.push("All required P0 UI states are captured across all UI modules.");
  } else {
    const byMod = new Map();
    for (const item of missingP0) {
      const modId = cleanId(item.moduleId);
      if (!byMod.has(modId)) byMod.set(modId, []);
      byMod.get(modId).push(cleanId(item.stateKey));
    }
    lines.push(`### Top Remaining P0 Gaps (${missingP0.length} total across ${byMod.size} modules)`);
    lines.push("");
    lines.push("| Module ID | Missing P0 | Sample State Keys |");
    lines.push("| --- | ---: | --- |");
    let shown = 0;
    for (const [modId, keys] of byMod.entries()) {
      if (shown >= 12) break;
      const sample = keys.slice(0, 4).map((k) => `\`${k}\``).join(", ") + (keys.length > 4 ? ` (+${keys.length - 4})` : "");
      lines.push(`| \`${modId}\` | ${keys.length} | ${sample} |`);
      shown++;
    }
    if (byMod.size > 12) {
      lines.push(`| _...and ${byMod.size - 12} more modules_ | — | See Dashboard Overview QA Gate |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

function main() {
  const args = process.argv.slice(2);
  let siteDir = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--site" && args[i + 1]) siteDir = resolve(args[++i]);
    else throw new Error(`Unknown argument: ${args[i]}`);
  }
  if (!siteDir) throw new Error("Usage: node scripts/write-qa-summary.mjs --site <dir>");
  const overview = JSON.parse(readFileSync(join(siteDir, "data/overview.json"), "utf8"));
  process.stdout.write(formatQaStepSummary(overview));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}

import { describe, it, expect } from "vitest";
import { scaffoldFiles } from "./scaffold";
import { parseConfig } from "./config";

describe("scaffoldFiles", () => {
  const files = scaffoldFiles();
  const byPath = (p: string) => files.find((f) => f.path === p)?.content ?? "";
  const fileContent = byPath;

  it("emits the config, the attester, every engine workflow, the optional sensor-repair workflow, and both agent templates", () => {
    expect(files.map((f) => f.path)).toEqual([
      ".research/config.json",
      ".research/attester.md",
      ".github/workflows/sense.yml",
      ".github/workflows/decline.yml",
      ".github/workflows/merged.yml",
      ".github/workflows/site.yml",
      ".github/workflows/sensor-repair.yml",
      ".github/workflows/interpretation.md",
      ".github/workflows/comment-resolution.md",
    ]);
  });

  it("merged.yml is the acceptance half of decline.yml", () => {
    const merged = byPath(".github/workflows/merged.yml");
    expect(merged).toContain("types: [closed]");
    expect(merged).toContain("github.event.pull_request.merged == true");
    expect(merged).toContain("record-verification");
    expect(merged).toContain("permission-contents: write");
    // Base context: needs no merge ref, and checks out no PR code.
    expect(merged).toContain("pull_request_target:");
    expect(merged).not.toMatch(/^\s*pull_request:/m);
    expect(merged).not.toMatch(/^\s*ref:/m);
    // No concurrency group: a shared one cancels *pending* runs, which would
    // silently drop a verification whenever two data-PRs merge close together.
    expect(merged).not.toContain("concurrency:");
  });

  it("scaffolds an attester description the export can project", () => {
    const attester = byPath(".research/attester.md");
    expect(attester).toContain("# Sensor attester");
    // The framework states its own mechanism; the instance states its scheme.
    expect(attester).toContain("TODO:");
    expect(attester).toContain("descriptor scheme");
  });

  it("scaffolds the site workflow", () => {
    const site = byPath(".github/workflows/site.yml");
    expect(site).toContain("actions/deploy-pages");
    expect(site).toContain("npx --yes github:norabble/continuous-research#v0.1.7 site");
    expect(site).toContain("pages: write");
    // A fresh scaffold ships site.enabled=false, so the engine writes no
    // _site/ — packaging/uploading must be gated on _site/ existing and the
    // separate deploy job must gate on build.outputs.has_site == 'true', or
    // every PR/push fails CI out of the box.
    expect(site.match(/if: hashFiles\('_site\/\*\*'\) != ''/g)).toHaveLength(2);
    expect(site).toContain("needs: build");
    expect(site).toContain("if: needs.build.outputs.has_site == 'true'");
    expect(site).toContain("if: steps.deploy.outcome == 'failure'");
    // PR builds must run in base context (pull_request_target): the default
    // github-pages environment branch policy only lets the default branch
    // deploy, and pull_request runs deploy from refs/pull/N/merge.
    expect(site).toContain("pull_request_target:");
    expect(site).not.toMatch(/^\s*pull_request:/m);
    // PR events matter only for data-PRs; push/dispatch always rebuild. The
    // gate's event name must match the trigger, or it never applies.
    expect(site).toContain(
      "github.event_name != 'pull_request_target' ||\n" +
        "      contains(join(github.event.pull_request.labels.*.name, ','), 'data:')",
    );
    // Literal Actions expressions must survive (not TS interpolation).
    expect(site).toContain(
      "url: ${{ steps.deploy.outputs.page_url || steps.deploy-retry.outputs.page_url }}",
    );
    expect(site).toContain("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
  });

  it("config template carries a disabled site block", () => {
    const config = JSON.parse(byPath(".research/config.json")) as unknown;
    expect((config as { site: unknown }).site).toEqual({
      enabled: false,
      title: "TODO: your project title",
    });
  });

  it("comment-resolution.md uses the slash-command trigger and sanitized text", () => {
    const res = byPath(".github/workflows/comment-resolution.md");
    expect(res).toContain("slash_command:");
    expect(res).toContain("name: resolve");
    expect(res).toContain("\nmodel: gemini-3.5-flash-lite\n");
    expect(res).toContain("threat-detection: false");
    // Sanitized comment interpolation must survive as a literal expression,
    // with no stray escaping around backticks.
    expect(res).toContain("${{ steps.sanitized.outputs.text }}");
    expect(res).not.toContain("\\`");
    expect(res).toContain("protected-files: allowed");
    expect(res).toContain("add-comment:");
  });

  it("emits a parseable config with a sensor", () => {
    expect(parseConfig(byPath(".research/config.json")).sensor).toBeTruthy();
  });

  it("sense.yml mints an App token and hands it to the engine", () => {
    const sense = byPath(".github/workflows/sense.yml");
    expect(sense).toContain(
      "actions/create-github-app-token@f418cff399f7aef4c2f0ad47e25ca7a6abbdd6fc # v3.4.0",
    );
    // Literal Actions expressions must survive (not TS interpolation).
    expect(sense).toContain("app-id: ${{ secrets.CONTINUOUS_RESEARCH_APP_ID }}");
    expect(sense).toContain("GITHUB_TOKEN: ${{ steps.app-token.outputs.token }}");
    expect(sense).toContain("concurrency:");
    expect(sense).toContain("timeout-minutes:");
    // The engine ref is pinned — instances upgrade deliberately, not on HEAD.
    expect(sense).toContain("npx --yes github:norabble/continuous-research#v0.1.7 sense");
    // The workflow's own token stays read-only; the App does the writes.
    expect(sense).toContain("contents: read");
  });

  it("decline.yml gates on closed-unmerged data-PRs", () => {
    const decline = byPath(".github/workflows/decline.yml");
    expect(decline).toContain("types: [closed]");
    expect(decline).toContain("github.event.pull_request.merged == false");
    expect(decline).toContain("timeout-minutes:");
    expect(decline).toContain("record-decline");
  });

  it("sense template escalates drift after the engine run", () => {
    const sense = byPath(".github/workflows/sense.yml");
    expect(sense).toContain("escalate-drift");
    // Escalation runs on the App token (issues write), same as the engine.
    expect(sense.indexOf("escalate-drift")).toBeGreaterThan(sense.indexOf("app-token"));
  });

  it("scaffolds the optional sensor-repair workflow", () => {
    const repair = byPath(".github/workflows/sensor-repair.yml");
    expect(repair).toContain("anthropics/claude-code-action");
    expect(repair).toContain("allowed_bots");
    // Three-job token isolation: repair -> tokenless verify -> code-exec-free ship.
    expect(repair).toContain("needs: repair");
    expect(repair).toContain("needs: verify");
    const shipSection = repair.slice(repair.indexOf("\n  ship:\n"));
    expect(shipSection).not.toContain("node --test");
    expect(shipSection).toContain("grep -q '\\.\\.'");
    // Actions expressions survived TS-template escaping into the output:
    expect(repair).toContain("${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}");
    expect(repair).toContain("${GH_TOKEN}"); // shell brace expansion intact too
  });

  it("interpretation.md carries the proven gh-aw safe-output contract", () => {
    const interp = byPath(".github/workflows/interpretation.md");
    expect(interp).toContain("\nmodel: gemini-3.5-flash-lite\n");
    expect(interp).toContain("\nmax-turns: 35\n");
    expect(interp).toContain("github pull_request_read");
    expect(interp).toContain("threat-detection: false");
    expect(interp).toContain("push-to-pull-request-branch:");
    expect(interp).toContain("protected-files: allowed");
    expect(interp).toContain('".research/impact/*.md"');
    expect(interp).toContain('"findings.md"');
    expect(interp).toContain("types: [opened, reopened]");
    expect(interp).toContain("startsWith(github.event.pull_request.head.ref, 'data/')");
    // Instance-specific TODOs the author must fill in.
    expect(interp).toContain("your-app-slug");
    // The annotation example must be a fenced block, NOT an HTML comment —
    // the gh-aw prompt renderer strips HTML comments even inside code spans.
    expect(interp).toContain(
      "claim: <id> | backs: <result keys> | status: <status> | editions: <descriptors>",
    );
    expect(interp).not.toContain("<!--");
  });

  it("lets the interpretation step record only the edition it was triggered by", () => {
    // The whole safety argument for agent-written linkage: the descriptor comes
    // from the data: label, so this is capture, not judgment.
    const interp = byPath(".github/workflows/interpretation.md");
    expect(interp).toContain("and **only** that one");
    expect(interp).toContain("Never name any other edition and never remove one");
    // Comment resolution is triggered by a reviewer, so it is entitled to none.
    const resolve = byPath(".github/workflows/comment-resolution.md");
    expect(resolve).toContain("leave each annotation's");
    expect(resolve).toContain("there is no edition you are entitled to");
  });

  it("pins every action reference to a full commit SHA", () => {
    for (const f of scaffoldFiles()) {
      for (const line of f.content.split("\n")) {
        if (line.includes("uses:")) {
          expect(line, `${f.path}: ${line}`).toMatch(/@[0-9a-f]{40} # v\d/);
        }
      }
    }
  });

  it("engine-running workflows use node 24 (npm 11 installs commit-pinned git deps)", () => {
    for (const p of ["sense.yml", "decline.yml", "merged.yml", "site.yml"]) {
      expect(fileContent(`.github/workflows/${p}`)).toContain('node-version: "24"');
    }
  });

  it("decline writes main via the App token, not GITHUB_TOKEN", () => {
    const decline = fileContent(".github/workflows/decline.yml");
    expect(decline).toContain("create-github-app-token");
    expect(decline).toContain("permission-contents: write");
    expect(decline).not.toMatch(/GITHUB_TOKEN: \$\{\{ secrets.GITHUB_TOKEN \}\}/);
  });

  it("site inlines the Pages upload (no composite with nested unpinned refs)", () => {
    const site = fileContent(".github/workflows/site.yml");
    expect(site).not.toContain("upload-pages-artifact");
    expect(site).toContain("name: github-pages");
  });

  it("site never cancels a deploy already in flight", () => {
    // Merging a data-PR fires `push` and `pull_request_target: closed`
    // together. They share the `site` concurrency group, so a cancelling
    // group lets the closed run — which only refreshes the pending list —
    // kill the push run, which is the one that actually deploys. Observed
    // 2026-07-27: the github-pages deployment went straight to `error` and
    // the site stayed on its previous build.
    const site = fileContent(".github/workflows/site.yml");
    expect(site).toContain("group: site");
    expect(site).toContain("cancel-in-progress: false");
    expect(site).not.toContain("cancel-in-progress: true");
  });

  it("every scaffolded checkout disables persist-credentials", () => {
    for (const file of scaffoldFiles()) {
      if (!file.path.endsWith(".yml")) continue;
      const checkouts = [...file.content.matchAll(/uses: actions\/checkout@/g)].length;
      const disabled = [...file.content.matchAll(/persist-credentials:\s*false/g)].length;
      expect(disabled, `${file.path} should set persist-credentials: false on every checkout`).toBe(
        checkouts,
      );
    }
  });
});

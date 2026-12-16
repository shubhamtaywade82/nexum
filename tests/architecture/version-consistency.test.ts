/**
 * NEX-017 — public version claims agree with package.json.
 *
 * The v2.3.x/v2.4 labels used in code comments and narrative docs name
 * internal evolution-series milestones, not package releases: those features
 * shipped inside the published 2.0.0 line. This suite pins that the package
 * version, README status, newest changelog release, and the versioning note
 * all tell the same story, so a milestone label can never masquerade as a
 * release again.
 */
import { describe, it, expect } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");
const read = (file: string): string => readFileSync(join(root, file), "utf8");

const pkg = JSON.parse(read("package.json")) as { version: string };
const changelog = read("CHANGELOG.md");
const readme = read("README.md");
const evolutionDoc = read("docs/HARNESS_EVOLUTION.md");

const releaseHeadings = [...changelog.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
const newestRelease = releaseHeadings.find((h) => !/^Unreleased$/i.test(h));

describe("public version consistency (NEX-017)", () => {
  it("README status names the package version", () => {
    expect(readme).toContain(`Stable (${pkg.version})`);
  });

  it("the newest changelog release is the package version", () => {
    expect(newestRelease).toMatch(new RegExp(`^${pkg.version.replace(/\./g, "\\.")}\\b`));
  });

  it("no changelog release heading claims a v2.3/v2.4 package release", () => {
    expect(releaseHeadings.filter((h) => /^v?2\.[34]\b/.test(h))).toEqual([]);
  });

  it("changelog and evolution doc both carry the milestone versioning note", () => {
    expect(changelog).toMatch(/Versioning note/);
    expect(evolutionDoc).toMatch(/Versioning note/);
  });
});

/**
 * Discovers and loads skills from disk. Never throws for a single bad
 * skill directory — malformed or missing SKILL.md is skipped, not fatal,
 * since skills are an optional enhancement, not a hard dependency.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import matter from "@11ty/gray-matter";
import { SkillContent, SkillMeta, SkillScope } from "./types.js";
import { workspaceStateDir } from "../platform/paths.js";

export interface DiscoverOptions {
  workspaceRoot: string;
  /** Override for tests; defaults to os.homedir(). */
  homeDir?: string;
  /**
   * Whether the workspace's own skills may load. A skill is instructions the
   * model follows, so a repository that ships one must not get it injected
   * into the system prompt until the workspace is trusted (the caller decides;
   * see the workspace trust gate in cli/workspace-trust.ts). Defaults to false:
   * fail closed. Global skills under homeDir always load.
   */
  workspaceTrusted?: boolean;
}

/**
 * Skill roots under a base directory, highest priority first: Nexum's own
 * `.nexum/skills`, then the cross-agent `.agents/skills` that the skills CLI and
 * other agents install into, so one installed library serves every agent.
 */
function skillRoots(base: string): string[] {
  return [join(workspaceStateDir(base), "skills"), join(base, ".agents", "skills")];
}

function listSkillDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    // statSync, not Dirent.isDirectory(): skill installers often symlink each skill in
    return readdirSync(dir)
      .map((name) => join(dir, name))
      .filter((path) => {
        try {
          return statSync(path).isDirectory();
        } catch {
          return false;
        }
      });
  } catch {
    // unreadable skills directory — skip, not fatal
    return [];
  }
}

function loadScope(base: string, scope: SkillScope): SkillMeta[] {
  return skillRoots(base)
    .flatMap(listSkillDirs)
    .map((dir) => loadSkillMeta(dir, scope))
    .filter((s): s is SkillMeta => s != null);
}

function listResourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    return (readdirSync(dir, { recursive: true }) as string[]).filter((entry) => {
      try {
        return statSync(join(dir, entry)).isFile();
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}

/** Reads and parses one skill's SKILL.md into SkillMeta. Returns null if missing/malformed. */
export function loadSkillMeta(skillDir: string, scope: SkillScope): SkillMeta | null {
  const path = join(skillDir, "SKILL.md");
  if (!existsSync(path)) return null;
  try {
    const raw = readFileSync(path, "utf8");
    const { data } = matter(raw);
    const id = skillDir.split(/[/\\]/).filter(Boolean).pop() ?? "";
    if (!id) return null;
    return {
      id,
      name: typeof data.name === "string" && data.name ? data.name : id,
      description: typeof data.description === "string" ? data.description : "",
      tags: Array.isArray(data.tags) ? data.tags.filter((t): t is string => typeof t === "string") : [],
      version: typeof data.version === "string" && data.version ? data.version : "0.0.0",
      language: typeof data.language === "string" && data.language ? data.language : undefined,
      scope,
      dir: skillDir,
      path,
      // Honored, not ignored: such a skill is loaded only by an explicit pin, never selected for a prompt.
      ...(data["disable-model-invocation"] === true ? { disableModelInvocation: true } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Scans the workspace and home skill roots (`.nexum/skills`, then
 * `.agents/skills`) for skill directories, parsing SKILL.md frontmatter only
 * (cheap). Within a scope the first root wins an id; workspace skills override
 * global skills sharing an id.
 */
export function discoverSkills(opts: DiscoverOptions): SkillMeta[] {
  const global = loadScope(opts.homeDir ?? homedir(), "global");
  const workspace = opts.workspaceTrusted === true ? loadScope(opts.workspaceRoot, "workspace") : [];

  const byId = new Map<string, SkillMeta>();
  // First-wins per id per scope; workspace always beats global.
  for (const skill of global) {
    const existing = byId.get(skill.id);
    if (!existing || existing.scope !== skill.scope) byId.set(skill.id, skill);
  }
  for (const skill of workspace) {
    const existing = byId.get(skill.id);
    if (!existing || existing.scope !== skill.scope) byId.set(skill.id, skill); // workspace wins
  }
  return [...byId.values()];
}

/** Lazily loads full content (body + reference/script/template listings) for one skill. */
export function loadSkillContent(meta: SkillMeta): SkillContent {
  const raw = readFileSync(meta.path, "utf8");
  const { content } = matter(raw);
  return {
    ...meta,
    body: content.trim(),
    references: listResourceFiles(join(meta.dir, "references")),
    scripts: listResourceFiles(join(meta.dir, "scripts")),
    templates: listResourceFiles(join(meta.dir, "templates")),
  };
}

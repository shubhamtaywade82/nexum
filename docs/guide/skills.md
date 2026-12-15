# Custom Skills & Prompts

Skills are reusable Markdown instructions placed in `.nexum/skills/<skill-name>/SKILL.md`.

Nexum also reads the cross-agent `.agents/skills/` directory, where the `skills` CLI and other agents install skills, so a library installed once (for example `npx skills add addyosmani/agent-skills`) serves Nexum too. Search order, highest priority first:

| Location                      | Scope                               |
| ----------------------------- | ----------------------------------- |
| `<workspace>/.nexum/skills/`  | workspace (trusted workspaces only) |
| `<workspace>/.agents/skills/` | workspace (trusted workspaces only) |
| `~/.nexum/skills/`            | global                              |
| `~/.agents/skills/`           | global                              |

A workspace skill overrides a global skill with the same id; within one scope `.nexum` wins over `.agents`. Symlinked skill directories are followed. Only the best-matching skills are injected per prompt, so a large installed library does not inflate every turn.

---

## Skill Format

```markdown
---
name: Clean Architecture Refactoring
description: Guides refactoring towards SOLID principles and clean layer separation.
---

# Instructions

When refactoring:

1. Ensure all single-responsibility boundaries are clear.
2. Replace hardcoded dependencies with inversion of control.
3. Verify test coverage before and after changes.
```

---

## Activating Skills

- Browse skills via `/skills` overlay in the TUI.
- Pin active skills to the prompt using `/skills <id>`.

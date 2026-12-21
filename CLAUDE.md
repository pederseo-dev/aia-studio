# aia-studio

aia-studio was rebuilt from scratch, in parts, and released as 0.8.0. Read [docs/roadmap.md](docs/roadmap.md) first:
where it stands, what is next, the open topics and what is pending. Don't build on a topic that is still open there.
Each decision in full, and the history of the rebuild, is in [docs/rebuild.md](docs/rebuild.md) (closed; read the
part you need).

## Language

- **Everything in the project is in English**: the editor UI (HTML, `title`/`aria-label`, menus, notices, help),
  code (identifiers, file names), comments, error messages, command help and the docs in use (`README.md`,
  `docs/roadmap.md`). UI terms follow Rive/Moho (Layers, Assets, Bone, Pose, Setup, Parameters, Switch…).
- **The conversation with the user stays in Spanish.**
- The records of the previous version in `docs/v1/` stay as they were written (partly in Spanish). They are
  references, not the current design.

## Checks

- `npm test` and `npm run typecheck` (tsc over JS with JSDoc) must pass before each commit. The `.githooks/pre-commit`
  hook runs both; enable it once per clone with `git config core.hooksPath .githooks`.
- Documents live in `documents/` (ignored by git; never commit it). To try something in the browser, use `prueba_*`
  documents and delete them afterwards.

## How we work

- **One chat at a time**, working in this folder on the `main` branch, one task after another. No extra sessions,
  worktrees or parallel work unless the user asks. The editor preview runs on **localhost:5174** only.
- `docs/roadmap.md` is the shared memory: decisions, the plan and each step go there, kept short, so a new chat can
  pick up without the old conversation. `docs/rebuild.md` is not added to any more.
- **Agents** (`.claude/agents/`), used when closing a part, not for everyday edits:
  - `architecture`: does the architecture fit the project's size and the decisions (layers, one operations engine,
    the schema as the source, dead code, over-engineering).
  - `auditor`: bugs and edge cases with a failure scenario, plus the project's rules.
  - `ai-tester`: an outside AI with only the `aia` CLI builds something and reports what confused it, and the
    editor ↔ AI parity; its report goes to `docs/ai-tests/`.

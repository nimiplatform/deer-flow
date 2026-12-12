# DeerFlow

Before edits read each AGENTS.md from the target directory to this root.
Local rules live with each component. CLAUDE.md imports this guide.
See README.md, CONTRIBUTING.md and docs/guide/.

## Stack and checks

For standalone setup run `make config`, `make install`, then `make dev`.
Use localhost:2026 and logs/{gateway,frontend}.log. See `make help`.
Nginx serves Next.js (frontend, 3000), proxies /api/* to FastAPI (backend/app,
8001) and rewrites /api/langgraph/* to native routes. The Gateway hosts the
agent runtime and IM channels. Provisioner (8002) is optional for Kubernetes
or provisioner sandboxes. Read [topology](docs/agent-service-topology.md)
before changing ingress, bindings or mounts.

```bash
cd backend && make test && make test-blocking-io
cd backend && make format  # CI checks ruff format --check
cd backend && python -m pytest tests/path/test_x.py::test_name -q
cd frontend && pnpm check && pnpm test
cd frontend && pnpm rstest run <pattern>
make check-agent-guidance
```

## Every change

- Evaluate a packaged extension first. Reserve core changes for fixes, the
  LangGraph loop, memory, compaction and auth. When needed, add generic hooks to
  backend/packages/extension-api and keep business logic in extensions.
  See [hooks](backend/packages/harness/deerflow/extensions/AGENTS.md) and examples/.
- Plugins run with Gateway privileges. Operators load only trusted code via
  config.yaml and restart after every change. Keep plugins out of API-writable
  extensions_config.json. Both files come from root examples and are writable by the Gateway. Never commit them.
- Add regressions to the owning suite and update or remove obsolete tests
  together. Document changes in docs/guide/ or backend/docs/ in the same change.
  Edit README.md only for index links.
- Keep both backend and harness pyprojects, frontend/package.json and Helm
  version/appVersion aligned. Run `scripts/bump_version.sh <ver>` (includes uv.lock)
  and `scripts/verify_versions.sh <ver>`. Tag CI blocks drift. See RELEASING.md.
- Limit guides to scope, exact commands, pitfalls, rationale and links. Use positive
  sentences and explain why. Leave inventories, defaults and history in source.
- Keep Office preview parsers and resources in the `artifactPreviews`
  extension under examples/deerflow-extension-office-preview/. Rebuild
  its manifest and module graph after UI changes. Run packaged Office E2E
  fixtures, preserve downloads and state search limits.

<!-- nimicoding:managed:agents:start -->
# Nimi Coding Managed Block

- Canonical product authority lives under `.nimi/spec/**` (`*.authority.yaml` or `*.authority.md` only). Keep derived and local verification output under `.nimi/local/**`; it is never product authority.
- Invoke the pinned project-local CLI as `pnpm exec nimicoding` from the repository root (never a global `nimicoding` binary in `PATH`). Routine implementation against settled contracts needs no authority call; query on demand when editing `.nimi/spec/**` or resolving an authority, ownership, static-dependency, or explicit-link question.
- Before editing authority, running authority or code queries, or adding `@nimi-authority` markers, read `.nimi/methodology/authority-authoring.yaml` on demand for full commands, budgets, boundaries, and examples.
- After editing `.nimi/spec/**`, run `pnpm exec nimicoding authority fmt` on each changed file, then `pnpm exec nimicoding authority check .nimi/spec` on the complete canonical root. Refused, missing, or incomplete results supply no usable context; pause only decisions that depend on them.
<!-- nimicoding:managed:agents:end -->

<!-- nimi-app:managed:start -->
## Nimi App development

- For auditing adaptation feasibility or cost, creating, adapting, upgrading or releasing this App, read [the lifecycle skill](.agents/skills/nimi-app-lifecycle/SKILL.md) and only the relevant scenario. Audit-only requests do not begin implementation; prior reports remain evidence-dependent.
- `nimi.app.yaml` (`schema_version: 2`) is the sole declarative intent file (`carriers`, `locales.en`, `ai_slots`, `remote_access`, `surface_tone`, `storage_policy`, `build`), and `package.json` is the sole version source. Use `@nimiplatform/app-shell` (`<nimi-shell>`, `<nimi-status-pill>`, `<nimi-model-pill slot-id="...">`, `waitForNimiShell()`) and `nimiAppVitePlugin()` from `@nimiplatform/app-tools/vite`. Never import `@nimiplatform/app-shell/runtime` in `web`/`managed-web` carriers or use `<nimi-model-pill slot=...>`.
- Keep App-owned product behavior, Host code, business accounts and non-AI services with this repository. Declare registry versions for `@nimiplatform/sdk` and `@nimiplatform/app-shell`, plus `@nimiplatform/kit` for `native` Electron hosts or optional Kit UI and loopback OpenAI support. Keep the App's ranges when updating App Tools.
- Development and local `pack --target <t> --production` may consume complete local `.tgz` overrides; public `check --production`, `build --production`, `check/pack --storefront --production`, and `web-release` require published registry resolutions. `check` unconditionally verifies installed `node_modules` freshness for all `@nimiplatform/*` dependencies.
- App Tools owns its lifecycle skill, this block, managed release workflows and scaffold lock (for fresh scaffolds); preserve other instructions, product source and licenses. Existing adoption does not create a scaffold lock or redundant `.nimi/*.yaml` files.
- Maintain root `NIMI_APP.md` as the canonical English (`en`) user introduction (purpose, first steps, configuration, data handling, limitations and help) and `NIMI_APP.<lang>.md` for non-`en` locales; `NIMI_APP.en.md`, `metadata.readme` and README fallback are strictly forbidden. Sync never overwrites or recreates user introductions.
- Product-operation guides apply to their specific business tasks; they do not replace the Nimi development boundary.
- Reuse the user's confirmed scope and authorization. Report command checks separately from actual App journeys; unrun relevant paths remain NOT-VERIFIED.
<!-- nimi-app:managed:end -->

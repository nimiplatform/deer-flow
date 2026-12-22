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

- For Nimi feasibility, integration, upgrades, Home introductions, verification or release, use the [App lifecycle guide](.agents/skills/nimi-app-lifecycle/SKILL.md) and the relevant scenario. Follow this App's own guides for business tasks.
- Keep the user's scope and decisions. Audits and plans deliver evidence and recommendations. Implement only when authorized. Recheck earlier assumptions if inputs change.
- `nimi.app.yaml` v2 declares intent. `package.json` supplies the version. Preserve the App's Host, product logic, accounts, registry ranges and licenses. Use the public SDK and App Shell for Nimi access.
- **Keep integration non-intrusive and ownership clear**: Nimi Center (`<nimi-shell>`) owns sign-in, PC connection status, transient reconnect notices and model selection. Mount `<nimi-shell>` as an empty sibling (never wrap the App root) and gate Nimi actions on demand with `requireNimiRuntime()`. Do not add persistent Nimi status bars, connection badges or optional-slot nags to App headers, sidebars or onboarding. Unauthenticated usage, draft lifecycle and local/managed storage strategy belong strictly to the App, not Nimi.
- Keep the English Home introduction in `NIMI_APP.md` and translations in `NIMI_APP.<lang>.md` for other languages. Keep App-specific instructions outside this managed block and the lifecycle skill directory.
- Verify the actual user outcome. Report command checks separately and mark relevant unrun paths `NOT-VERIFIED` with their impact.
<!-- nimi-app:managed:end -->

# Pack examples

Fleet packs are versioned, reviewable ZIP inputs. The Web UI loads a pack's declared panels from the core at runtime; installing a new pack does not require rebuilding the Web UI.

State, durable jobs, history search, and agent orchestration are built into Fleet Core. They do not need a pack.

The built-in `fleet-agent-safety` pack groups two optional per-agent extensions: `system-prompts` and `jev-damage-control`. Extend shows their controls inside the pack. The pack switch enables or disables both; individual switches can leave it partially enabled. A partial pack can be disabled in one action or completed with **Enable all**. Neither member depends on the other. Proactive Ops uses Jev provider credentials directly, not the damage-control extension.

ZIP-installed packs are core-scoped today. A manifest's optional `requires` list names already-installed core packs; activation loads dependencies first, and deactivation stops unshared dependencies while refusing to disable one still required by another active pack.

## Proactive Ops

The complete source example is [`packs/proactive-ops`](../packs/proactive-ops):

- `fleet-pack.json`: version, activation scope, and declared capabilities
- `backend/index.ts`: registered core routes, tools, and durable workflows
- `ui/index.js`: dashboard and transcript Web Components
- `assets/mock-repo-template`: self-contained demonstration workspace

Build the shareable archive with:

```sh
cd apps/fleet-backend && npm run pack:proactive
```

This produces `dist/fleet-proactive-ops.zip`. Install it on a core, review the manifest, then activate it with `./fleet core pack install TARGET PATH` and `./fleet core pack activate TARGET fleet-proactive-ops`.

Pack activation executes reviewed backend code with core privileges. Browser modules execute in the Web UI origin and can use Fleet's authenticated API. Review both entries before activation.

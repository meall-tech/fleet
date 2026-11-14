# Pack examples

Fleet packs are versioned, reviewable ZIP inputs. The Web UI loads a pack's declared panels from the core at runtime; installing a new pack does not require rebuilding the Web UI.

The built-in `fleet-workspace` and `fleet-agent-safety` packs are per-agent bundles. Their pack switches enable or disable all member extensions; individual extension switches remain available and produce a visible partial state. `fleet-agent-safety` does not declare a dependency between `system-prompts` and `jev-damage-control`. Proactive Ops uses Jev provider credentials directly, not that extension.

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

# Glossary

This page standardizes terms used throughout the manual and CLI.

| Term | Meaning |
|---|---|
| **Agent** | A pi-durable conversation/work thread. The main conversation is one agent; forks and child conversations are additional agents. An agent belongs to a session and has its own transcript and selected extensions. |
| **Backend / core** | The Fleet process installed on a machine that hosts agent work. It owns provider credentials, session databases, tools, durable jobs, and data. In commands, *core* and *device* often refer to this backend endpoint. |
| **Client** | A Fleet Web UI, TUI, or compatible program that connects to a core. Clients do not host the remote agent execution. |
| **Device** | An entry in the client-side Fleet network describing a core endpoint and, for managed kinds, how Fleet can install/manage it. Device kind is `local`, `ssh`, `exe-dev`, `docker`, or `url`. |
| **Device token** | A bearer secret used by clients to authenticate to one core's Fleet API. It is distinct from AI provider credentials. |
| **Durable job** | A versioned, named workflow definition plus checkpointed run data. A run is owned by an agent conversation and resumes from persisted state after process interruption when the job implementation supports recovery. |
| **Extension** | Agent behavior added by a registered harness extension. Optional configurable extensions can be selected per agent and grouped in an agent-scope pack. Built-in core capabilities are not optional switches; extensions are not ZIP-installed core packs. |
| **Fleet network** | The operator's group of configured device connections. Its human-edited source is usually `fleet-network.yaml`; its local registry stores tokens, status, and UI state. |
| **Hub** | The local Fleet Web UI server. It stores the operator's shared device registry, proxies authenticated browser API requests, and multiplexes device streams. It is not the core backend. |
| **Pack** | A versioned grouping of optional capabilities. Built-in agent-scope packs group per-agent extensions; ZIP-installed core packs can add reviewed backend and Web UI runtime code, activated device-wide. |
| **Provider credential** | OAuth/API-key material used by an AI provider. It belongs in the core's private credential store, not the client registry or portable network bundle. |
| **Session** | A named unit of work on one core, with one SQLite-backed pi-durable harness and one or more agent conversations. The Web UI/TUI session chooser selects these. |
| **Task** | A pi-durable tracked unit of asynchronous or delegated work, exposed through task APIs and surfaced to clients. Tasks are runtime tracking records, not interchangeable with Fleet's versioned durable-job definitions. |
| **Workspace** | A directory on the core machine/container in which agents operate. It is independent of the client machine's local filesystem unless explicitly mounted or transferred. |

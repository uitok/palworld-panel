# Multi-instance PalPanel RFC

Status: proposed. The first migration and save-source labels ship in M4-5.

## Instance identity

An instance is a managed game-server installation and its runtime. Use
`instance_id` as its stable, opaque ID in storage, URLs, audit records, jobs,
and events. The reserved ID `default` represents the existing server. Its
display name, filesystem path, server mode, and ports may change independently.
A save source is a live save or an imported snapshot associated with an
instance. Activating a save source changes the panel's analysis selection.

Migration 11 adds `instance_id TEXT NOT NULL DEFAULT 'default'` to
`monitor_samples`, `schedules`, `mods`, and `save_sources`. Existing rows and
legacy inserts receive `default`. Reads expose the stored ID. Existing writes
retain their ID-based behavior and rely on the database default for new rows.
The current scheduler, server manager, and save-source activation still operate
in single-instance mode.

## Routing and authorization

1. Add an instance registry with the instance ID, server mode, configuration
   root, ports, runtime endpoint, and lifecycle state. Board-level settings
   such as identity management and panel updates remain panel-scoped.
2. Introduce `/api/instances/{instance_id}/...` for server, save, monitor, and
   schedule operations. Existing unprefixed routes resolve to `default`.
   Resolve and validate the URL ID once, then pass the resulting instance
   context from authorization through the service, persistence, and audit
   layers. Reject unknown IDs and requests to inaccessible instances.
3. Enforce the requested permission for the resolved instance. Scope job
   status, event delivery and replay, caches, portal sessions, and sidecar
   results to the authorized instance. Browser query keys include the instance
   ID and, for analysis, the source identity.

## Storage and runtime isolation

- Give each instance its own install root, config, game saves, backups, upload
  staging, logs, and save-index cache. Resolve paths against the registered
  root and validate path containment before selecting mounts or touching
  files. Validate unique service names and port bindings on creation.
- Keep SQLite as the panel's metadata store. Convert instance-scoped reads and
  writes to require an instance ID before enabling additional instances.
  Introduce composite lookup and uniqueness indexes where IDs and names can
  repeat. The active analysis source becomes unique per instance. Index
  monitor history by instance and timestamp and scheduled work by instance
  and due time. Extend the same boundary to jobs, audit attribution, alerts,
  configuration drafts, and breeding results before exposing isolation to users.
- Carry `instance_id`, `source_id`, and save fingerprint in work items and
  result cache keys. A reused file name, world UUID, or mod ID cannot select
  another instance's data or runtime. Shared release and catalog content is
  immutable and keyed separately.

## Sidecars and scheduling

Create an instance-bound game manager and monitor for each registered instance.
A panel scheduler dispatches due records into bounded instance queues. Use a
per-instance lease for disruptive jobs such as restart, restore, world reset,
and maintenance. Jobs record the instance before they are acknowledged so
recovery can restore the same context after restart. Sidecar requests use
instance-scoped authentication and allowed roots. A shared parser or
calculation worker can service multiple queues with bounded concurrency
and independent cancellation. A worker that supports only a fixed workspace
uses a dedicated process per instance. The active analysis source never
selects a game runtime endpoint.

## Live worlds and archived snapshots

| Save-source metadata | Content | Available behavior |
| --- | --- | --- |
| `kind: server`, `world_mode: live`, `read_only: false` | Save attached to the managed server. The runtime can be stopped. | Analysis plus live controls when permission and runtime state allow them. |
| `kind: import`, `world_mode: archive`, `read_only: true` | Imported offline snapshot. | Local indexing, browsing, breeding analysis, and archive catalog management. |

Existing save-source responses retain `kind` and add `instance_id`,
`world_mode`, and `read_only`. The `active` flag identifies the analysis
selection. Server-world operations still resolve the managed instance
directly through server endpoints. Existing indexed player responses identify
the selected source with `view.source_kind` and report live overlay
availability with `view.online_overlay`.

The archive view disables navigation to the live map and player center in its
save-data tabs. Direct live views identify their server data. The migration
wizard may read an archive as its source under a separately confirmed
operation targeting the server world. Future live mutations authorize and
resolve the target instance independently of the archive selection and
reject archive IDs as mutation targets.

## Rollout and validation

1. Ship additive schema and response changes with one active instance.
   Verify migration against a pre-change database and repeat the migration on
   the same database. Verify that legacy inserts and API callers still work.
2. Introduce the resolver and scoped persistence behind the existing
   `default` routes. Backfill any additional instance columns, then change
   the unique and lookup indexes in coordinated migrations.
3. Enable non-default instances only after cross-instance route, job, SSE,
   and storage isolation tests pass with two instances using overlapping
   resource identifiers. Exercise restarts and backup or restore against
   separate instances, including failure of one while the other serves work.
4. For single-instance rollback, preserve the additive columns and use a
   backup taken before enabling multi-instance writes. Older binaries assume
   globally scoped reads and writes, so disable multi-instance mode and
   restore the single-instance backup before running an older binary.

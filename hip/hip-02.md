# HIP-02: Investigate releases and code changes from a service

**Status — DRAFT**

# Background knowledge

A registered HertzBeat service can own monitors, several OpenTelemetry identities
and code locations. One identity consists of a service name, a namespace and a
deployment environment within a workspace. A rolling deployment can serve two
versions at once. A build can finish successfully yet never receive traffic.

A **deployment event** records what a pipeline reported. A **runtime observation**
records a version carried by a span, log or metric. A **confirmed link** records
an administrator's decision to trust a specific source repository or pipeline
URL. These have different lifetimes and different owners.

# Motivation

An operator investigating an alert needs to answer four questions quickly.

1. Which deployment was reported before the alert?
2. Which versions served traffic, and which had more errors or higher latency?
3. Which repository, revision and pipeline run can I inspect?
4. What did the active check observe at that time and after recovery?

A link to the latest build alone can send the operator to a rollback that took
place after the incident. Joining by service name alone can include staging or
a second team's service. Looking at a single revision can hide a reused version
tag during a canary rollout.

# Goals

## In Scope

- Add a Releases & changes tab to service detail. Carry the investigation
  window and origin from alerts, monitor detail and the service map.
- Ingest deployment events through one authenticated HTTP endpoint. Reuse the
  existing catalog, observability storage and version comparison.
- Show failed attempts, rollbacks, runtime evidence, version differences and
  paths to samples. Preserve independent evidence during a partial outage.
- Support approved GitHub and GitLab repositories, including self-hosted
  installations, and pipeline run links under a configured HTTPS base.

## Out of scope

The feature does not execute deployments, initiate rollbacks, manage provider
credentials or fetch source code from an event URL. A temporal association is
a lead for investigation. It cannot establish causality. Line attribution in
the existing log issue inspector still requires its own local repository
configuration and a verifiable stack frame.

# High Level Design

The CI system submits one immutable record per deployment transition. The
manager resolves the service in the authenticated workspace and reads
deployment history for the selected interval plus the preceding successful
deployment. If the latest successes before the window share one timestamp,
the API leaves the preceding deployment unset. For a tie within the window,
the user chooses a record even if the version tags match. The warehouse
supplies observations and the service's request, error and latency trend. The UI overlays the release markers, keeps the alert
instant visible, and loads detailed evidence on demand.

For example, suppose v1 succeeds at 10:00, a v2 rollout fails at 10:06, v2
succeeds at 10:09, the alert fires at 10:12 and v1 is restored at 10:15. The
initial selection for the alert is the 10:09 event. The failed attempt and
rollback are selectable. Seeing v1 and v2 in the same interval is valid.
Operators can compare the two traffic populations and follow a failing trace.

# Detailed Design

## Design & Implementation Details

**Identity.** An exact service request treats a missing dimension as an absent
value. A caller with incomplete labels can ask for discovery explicitly.
Discovery combines deployment records, catalog assignments and observed
identities. An active monitor binding can identify a registered service.
A conflict, insufficient information or an incomplete candidate set must not
silently select another deployment. The API reports `ready`, `ambiguous` or
`unbound`. An exact identity can have evidence without a registered owner.

**Persistence.** Store event fields in `hzb_deployment_event`, keyed by
workspace, event source and event ID. Index the workspace, service identity
and event time together. A replay with the same normalized fields returns the
original ID. A changed payload under the same key returns HTTP 409. Producers
use separate IDs for start, success, failure, cancellation and rollback.
Historical events survive unlinking a repository or deleting a service.
Operators should account for append-only storage growth in capacity planning.

**Runtime evidence.** Group bounded observations by version with first and last
timestamps and signal provenance. Only pair a repository with a revision from
the same resource. Deployment logs remain events. A missing bucket is a gap.
Comparison uses versions observed in traces and keeps the existing endpoint
and error-type samples. The change view displays version-specific outliers
against other requests in the same window. The active check view distinguishes
the last check at the alert, the last check in the window and current alerts.

**Links.** Store confirmations under `hertzbeat.confirmedDelivery` in the
registered entity. Keep imported code locations and pipeline fingerprints as
suggestions. Validate paths relative to the repository for monorepos. Resolve
a revision or pull request only against the matching confirmed repository.
Construct a Git comparison only for unique full revisions in the same
confirmed repository with complete results. Keep conflicting revisions
visible. A pipeline link must match its confirmed ID and stay on the exact
base URL or a child path.

## Public-facing Changes

### HTTP API

| Method and path | Contract |
| --- | --- |
| `POST /api/delivery/events` | Accept native JSON, structured CloudEvents 1.0 or supported CDEvents service deployment events. The body limit is 64 KiB. |
| `GET /api/entities/services/observations/context/changes` | Read an inclusive epoch millisecond window of up to 30 days by exact service, entity ID or monitor ID. Use `resolve=true` for incomplete hints. |
| `GET /api/entities/{id}/code-locations` | Read confirmed locations, pipelines, suggestions, fingerprints and the current settings revision. |
| `PUT /api/entities/{id}/code-locations` | Replace the confirmed location and pipeline arrays together. |
| `DELETE /api/entities/{id}/code-locations/{locationId}` | Remove one confirmed repository. |

Native events require `source`, `eventId`, `time`, `serviceName`, `version`
and `status`. Optional namespace, environment, rollback, artifact, Git and
pipeline fields add evidence. The native statuses are `STARTED`, `SUCCESS`,
`FAILED` and `CANCELLED`. The changes response caps each history at 100
records and reports truncation. Active check snapshots use the existing
24-hour monitor investigation limit.

The UI supplies the quoted settings revision in `If-Match`. The manager checks
it while holding a write lock and rejects a stale update with HTTP 412. An
unconditional API update replaces the current settings. A general entity
edit cannot introduce or restore a confirmation.

# Security Considerations

The endpoints follow the existing administrator role and authenticated
workspace. Never accept a workspace selector from an event. Limit the CI
credential to the deployment environment and protect it as an administrator
secret. A narrower ingestion-only role is a potential future improvement.
Do not place credentials in URLs. Reject untrusted schemes, user information,
queries, fragments and unsafe path components. Treat repository and pipeline
metadata from telemetry, imports and reported deployments as untrusted.
Recheck workspace, service and window on navigation and before displaying
data. Keep the UI from linking out when confirmation cannot be read.

# Backward & Forward Compatibility

Apache HertzBeat 1.9.1 is the published base. The current development target
is 2.0.0. Existing producers can continue to send telemetry without any
deployment events. The new event table is included in B200 and V200 for H2,
MySQL and PostgreSQL. Published migrations remain unchanged.

## Revert

Stop the new event producers. For a full downgrade, stop writes and restore
the pre-upgrade database and configuration backup alongside the previous
application version. Retain an export of new event data if it must be kept.

## Upgrade

Back up metadata and configuration, then use the standard 2.0.0 upgrade.
Register or select a service, confirm its source and pipeline links and send
a test deployment. Verify identity, event replay and the selected environment
before enabling the producer in other environments.

# Alternatives

An external provider integration for every CI product would require
provider-specific tokens and polling. One event contract keeps deployment
state with the producer. Inferring deployments from first-seen tags would
lose failed attempts and mistake delayed sampling for a deployment time.

# Links

- [Integration guide](../home/docs/help/service_changes.md)
- [CI examples](../home/docs/help/service_changes_ci.md)
- [Datadog deployment tracking](https://docs.datadoghq.com/tracing/services/deployment_tracking/)
- [Datadog source code integration](https://docs.datadoghq.com/source_code/)
- [New Relic change tracking](https://docs.newrelic.com/docs/change-tracking/change-tracking-introduction/)
- [Apache HertzBeat release archive](https://archive.apache.org/dist/hertzbeat/1.9.1/)

Community discussion and voting are pending.

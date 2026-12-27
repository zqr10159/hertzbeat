---
id: service_changes
title: Service releases and changes (2.0 alpha)
sidebar_label: Releases and changes
keywords: [HertzBeat, deployments, CI/CD, OpenTelemetry, CloudEvents, CDEvents]
---

Open **Services → Releases & changes** on a service to see what was deployed before an alert, which versions were observed at runtime, and where to inspect the change. Start with one event in a test workspace. Once the record and its links look right, use the [CI/CD templates](./service_changes_ci.md).

## Prepare the workspace

Sign in as an administrator. In **Settings → API tokens** (`/settings/tokens`), generate tokens with an expiration date in the target workspace. Store them in your secret manager and inject only the one needed by each step.

| Task | API token scope | Where to use it |
| --- | --- | --- |
| Report a deployment or change confirmed links | `api-admin` | Protected deployment runner or administrator |
| Read changes and settings | `readonly-query` | Diagnostic client with administrator access |
| Export OTLP data | `otlp-ingest` | Telemetry exporter |

The endpoints require the administrator role in the shipped configuration. **An `api-admin` token grants broad administrative access.** There is no deployment-only token. Restrict who can edit the job and its destination, rotate the secret, and revoke it when retired. Keep it out of URLs, payloads, logs and application containers. Use a trusted HTTPS endpoint with certificate verification.

The authenticated credential selects the workspace. Use credentials from the same workspace for CI, telemetry and investigation. Do not send a workspace identifier or token in the query or event. `environment` separates deployments within a workspace. Separate production and staging credentials and use separate workspaces when you need an access boundary.

## Match the service to its telemetry

The example deploys version `1.8.4` of `shop/checkout` in `prod`. Set these **resource attributes** on the application producing telemetry. With an [OpenTelemetry SDK that supports environment variables](https://opentelemetry.io/docs/specs/otel/configuration/sdk-environment-variables/), merge the values with any existing attributes before starting the process.

```shell
export OTEL_SERVICE_NAME=checkout
export OTEL_RESOURCE_ATTRIBUTES='service.namespace=shop,deployment.environment.name=prod,service.version=1.8.4,vcs.repository.url.full=https://git.example.org/acme/shop,vcs.ref.head.revision=0123456789abcdef0123456789abcdef01234567'
```

| OTel resource | Event field | How HertzBeat uses it |
| --- | --- | --- |
| `service.name` | `serviceName` | Actual instrumented service name |
| `service.namespace` | `serviceNamespace` | Distinguishes services with the same name |
| `deployment.environment.name` | `environment` | Separates deployments, for example `prod` and `staging` |
| `service.version` | `version` | Matches a reported version to traces, logs or metrics |
| `vcs.repository.url.full` | `repositoryUrl` | HTTPS repository root for the deployed code |
| `vcs.ref.head.revision` or `git.commit.sha` | `commitSha` | Full deployed commit SHA on the same resource as the repository |

Match case and spelling exactly. `v1.8.4` and `1.8.4` are distinct. In an exact query, omitting the namespace or environment selects records where that dimension is absent. Use the same omission in the application and event. A generated catalog name such as `otel-…` can differ from `service.name`.

Event history works without telemetry or a registered entity. For runtime evidence, configure GreptimeDB storage (`warehouse.store.greptime.enabled`) and export OTLP signals to the same workspace. The HTTP paths are `/api/otlp/v1/traces`, `/api/otlp/v1/logs` and `/api/otlp/v1/metrics`. Generate traffic and verify the resource attributes in **Explore**. Keep the version, repository and SHA together on each resource. If you send both revision keys, give them the same value. Reporting an event does not create a catalog entry.

## Send one deployment and verify a replay

Use the [shared CI helper](./service_changes_ci.md) in a fresh private directory in a test workspace. For a registered service, **Manage links → Report a delivery event** pre-fills the service identity. The lookup below uses **25 December 2026, 01:00 UTC**. For live deployments, take the time, version and full SHA from the actual rollout. If the application omits a namespace or environment, unset the corresponding variable.

```bash
set -eu
export HB_SERVICE_NAME=checkout HB_SERVICE_NAMESPACE=shop HB_ENVIRONMENT=prod
export HB_SOURCE=/github/acme/shop HB_PIPELINE_ID=github-checkout-prod
export HB_ATTEMPT=87-1 HB_STATUS=SUCCESS HB_TIME_MS=1798160400000
export HB_VERSION=1.8.4 HB_COMMIT_SHA=0123456789abcdef0123456789abcdef01234567
export HB_REPOSITORY_URL=https://git.example.org/acme/shop HB_PULL_REQUEST=42
export HB_RUN_URL="$HB_REPOSITORY_URL/actions/runs/87"
export HB_JOB_URL="$HB_RUN_URL/job/197"
bash script/ci/hertzbeat-delivery.sh prepare delivery.json
```

Archive the file. In a protected step, set `HERTZBEAT_URL` to your trusted HTTPS origin and inject `HERTZBEAT_TOKEN` from the secret manager. To verify replay, send the same file twice to `POST /api/delivery/events`.

```bash
bash script/ci/hertzbeat-delivery.sh send delivery.json
bash script/ci/hertzbeat-delivery.sh send delivery.json
```

The helper checks the receipt against the saved ID. A new event prints `duplicate=false`, then the replay prints `duplicate=true`. Only one record remains. Changing data under the same workspace, `source` and `eventId` returns HTTP 409. **Retry with the original file.** Give a real rollback a new attempt ID, the restored version and `HB_ROLLBACK=true`.

### Find the record

On the same HertzBeat host, open this path for the example's 00:30–01:30 UTC window. The fixed window matters when the deployment predates the current time preset.

```text
/observability/services?section=changes&observed=true&serviceName=checkout&serviceNamespace=shop&environment=prod&start=1798158600000&end=1798162200000&timeZone=UTC
```

For an API check, inject a read token as `HERTZBEAT_READ_TOKEN` and run the following in Bash.

```bash
set +x
set -euo pipefail
printf 'Authorization: Bearer %s\n' "${HERTZBEAT_READ_TOKEN:?}" |
  curl --disable --proto '=https' --fail --silent --show-error --header @- --get \
    --data-urlencode 'start=1798158600000' --data-urlencode 'end=1798162200000' \
    --data-urlencode 'serviceName=checkout' --data-urlencode 'serviceNamespace=shop' \
    --data-urlencode 'environment=prod' \
    "${HERTZBEAT_URL%/}/api/entities/services/observations/context/changes" |
  jq -e '.data | {workspaceId, state, identity, candidates, events, previous, versions, deployments, trend, telemetry, truncated}'
```

Expect `state` to be `ready`, the three matching identity fields, and the event in `events`. For a live deployment, open [Services](./service_observability.md), choose **Registered services** and open the matching service, open **Releases & changes**, and choose a range covering the rollout. Where available, **View service changes** also opens the investigation from an alert, monitor or service map.

## Confirm repositories and pipelines

1. Check the namespace and environment. If **Manage links** is missing, use **Change catalog assignment → Choose a catalog service** to select an existing service. A manual assignment affects that logical service in every environment. For a new service with telemetry, open **Service overview → Register observed services**, review the deployment and confirm registration. Return to **Releases & changes**.
2. Select the deployment and open **Manage links**. Check the entity and monitors. Use **Review repository** or **Add repository**, verify the HTTPS root and choose the Git host independently of the CI system. For this example, select GitHub for `https://git.example.org/acme/shop`. In a monorepo, enter one relative path or glob per line, such as `services/checkout/**`. Leave it blank for the whole repository.
3. Use **Review pipeline** or **Add pipeline**. Confirm `github-checkout-prod` with the narrow base `https://git.example.org/acme/shop/actions/runs`. Save and check the links on the selected release.

Suggestions from the selected event or catalog require confirmation. Verify the host, project and path before saving. Settings cover **all deployments of the entity**. Removing a link keeps the history.

| Git host (`provider`) | Links for a matching confirmed repository |
| --- | --- |
| GitHub (`github`) | Repository, commit, PR, file line and Git diff. Use `owner/repo`. |
| GitLab (`gitlab`) | Repository, commit, MR, file line and Git diff. Subgroups are supported. |
| Gitea (`gitea`) | Repository, commit, PR and file line. Compare the two commits locally. |
| Other Git host (`git`) | Repository root only. Copy the full SHA and file location for manual lookup. |

- **Code links** to commits and lines need a full 40- or 64-digit SHA. File links use the deployed revision. Set `pullRequest` to the project-local review number.
- **Pipeline links** require an exact `pipelineId` match. Check each of `runUrl`, `jobUrl` and `deploymentUrl` against the same base. Only the base itself or a path starting with the base followed by `/` is trusted. This excludes `/actions/runs-other` and other hosts.
- **URL rules** apply even to unconfirmed event fields. Use absolute HTTPS URLs up to 2,048 characters. Omit credentials, queries, fragments, percent escapes, empty path segments, `.` and `..`. Use letters, digits, `.`, `_`, `-` and `~` in pipeline path segments. Prefer canonical repository URLs without a trailing slash or `.git`. HertzBeat constructs links locally and does not fetch source code or validate a remote revision.

### Automate the settings

First read `GET /api/entities/{entityId}/code-locations`. Send only `locations` and `pipelines` to `PUT` on the same path. **Both arrays replace the saved lists.** Merge with the latest settings and preserve existing location IDs. Omit `id` for a new repository. The following body is for an entity with no other links.

```json
{
  "locations": [
    {
      "provider": "github",
      "repositoryUrl": "https://git.example.org/acme/shop",
      "paths": ["services/checkout/**"]
    }
  ],
  "pipelines": [
    {
      "id": "github-checkout-prod",
      "url": "https://git.example.org/acme/shop/actions/runs"
    }
  ]
}
```

Each entity supports up to 32 unique repositories and 32 pipelines with unique IDs. Each repository needs a `paths` array with up to 32 relative patterns of at most 512 characters each. Use `[]` for the entire repository. To remove a repository independently, use `DELETE /api/entities/{entityId}/code-locations/{locationId}`. To remove a pipeline, omit it from the replacement list.

Check that the bound paths cover the repository-relative stack file. Use a directory or filename, `*` and `?` within a segment, or `**` for zero or more path segments. For example, `src/main/java/shipping/**` covers `src/main/java/shipping/Quote.java`. Check this mapping if the service cannot open the native line and commit links.

GET, PUT and DELETE return `data.revision`, a 64-character lowercase hexadecimal string for the confirmed settings. The UI sends that value in double quotes in `If-Match` on PUT and DELETE. Independent API clients may omit the header, but then a stale edit can overwrite someone else's changes. Keep `revision` out of the PUT body.

For a conditional update, set `ENTITY_ID` to the verified entity ID. In a new, private directory, save the full GET response and prepare the editable body. Use Bash and the same read token as above.

```bash
set +x
set -euo pipefail
umask 077
set -C
endpoint="${HERTZBEAT_URL%/}/api/entities/${ENTITY_ID:?}/code-locations"
printf 'Authorization: Bearer %s\n' "${HERTZBEAT_READ_TOKEN:?}" |
  curl --disable --proto '=https' --fail --silent --show-error --header @- "$endpoint" |
  jq -e 'select(.data.revision | test("^[a-f0-9]{64}$"))' > settings-before.json
jq '.data | {locations, pipelines}' settings-before.json > settings.json
```

Edit `settings.json` and review the changes. Keep `settings-before.json` unchanged. Submit the replacement with the administrator token.

```bash
set +x
set -euo pipefail
endpoint="${HERTZBEAT_URL%/}/api/entities/${ENTITY_ID:?}/code-locations"
revision=$(jq -er '.data.revision | select(test("^[a-f0-9]{64}$"))' settings-before.json)
printf 'Authorization: Bearer %s\n' "${HERTZBEAT_TOKEN:?}" |
  curl --disable --proto '=https' --fail --silent --show-error --header @- \
    --request PUT --header "If-Match: \"$revision\"" \
    --header 'Content-Type: application/json' --data-binary @settings.json "$endpoint" |
  jq -e '.data | {revision, locations, pipelines}'
```

Use the returned revision for the next edit. HTTP 412 means the settings changed. Read them again, reconcile your edits and retry with the new revision. An unquoted value, a list or `*` returns HTTP 400. A missing entity, an entity outside the workspace or an unknown repository ID can return HTTP 404.

## Event formats

Send one JSON object per request, up to 64 KiB. `application/json` accepts the three formats below. `application/cloudevents+json` requires a structured CloudEvent. Batches, binary `ce-*` headers and `data_base64` are unsupported. Convert provider-specific webhook payloads before sending them.

### Native JSON

The helper writes this format. Omit unused fields. Unknown native keys, duplicate keys, blank strings, leading or trailing whitespace and control characters are rejected.

| Field | Requirement |
| --- | --- |
| `eventId`, `source` | Required strings up to 192 and 256 characters respectively. Use a stable path such as `/github/acme/shop` for the producer. |
| `time` | Required positive integer Unix timestamp in **milliseconds** |
| `serviceName`, `serviceNamespace`, `environment` | Up to 128 characters each. Only `serviceName` is required. |
| `version`, `artifact` | Required version and optional artifact identifier, up to 512 characters each. Use an identifier without a URL scheme. |
| `status`, `rollback` | Required `STARTED`, `SUCCESS`, `FAILED` or `CANCELLED`. Optional boolean `rollback` defaults to `false`. |
| `repositoryUrl`, `commitSha`, `pullRequest` | Optional repository URL, 7–40 or exactly 64 hexadecimal digits (normalized to lowercase), and a positive decimal **string** of up to 20 digits |
| `pipelineId` | Optional, up to 128 characters. Start with an ASCII letter or digit, then use letters, digits or `._:/@-`. Avoid `..` and `//`. |
| `runUrl`, `jobUrl`, `deploymentUrl` | Optional HTTPS links subject to the URL rules above |

### Structured CloudEvents 1.0

Use a URI reference for `source` and an RFC 3339 timestamp with a time zone. The envelope supplies `id`, `source` and `time`. Omit `eventId`, `source` and `time` from the native `data` object. A type starting with `dev.cdevents.` selects the CDEvents parser.

```json
{
  "specversion": "1.0",
  "id": "checkout-prod-88-1-FAILED",
  "source": "/github/acme/shop",
  "type": "org.example.deployment",
  "time": "2026-12-25T01:10:00Z",
  "datacontenttype": "application/json",
  "data": {
    "serviceName": "checkout",
    "serviceNamespace": "shop",
    "environment": "prod",
    "version": "1.8.5",
    "status": "FAILED"
  }
}
```

### CDEvents service.deployed

Only the following type and context combinations are accepted. Send the full event as JSON.

| `context.type` | Context version field |
| --- | --- |
| `dev.cdevents.service.deployed.0.2.0` | `context.version` of `0.4.0` or `0.4.1` |
| `dev.cdevents.service.deployed.0.3.0` | `context.specversion` of `0.5.0` |

```json
{
  "context": {
    "specversion": "0.5.0",
    "id": "checkout-prod-89-1-SUCCESS",
    "source": "/cd/shop",
    "type": "dev.cdevents.service.deployed.0.3.0",
    "timestamp": "2026-12-25T01:20:00Z"
  },
  "subject": {
    "id": "checkout",
    "type": "service",
    "content": {
      "environment": { "id": "prod" },
      "artifactId": "pkg:oci/checkout@1.8.5"
    }
  },
  "customDataContentType": "application/json",
  "customData": {
    "serviceNamespace": "shop",
    "version": "1.8.5"
  }
}
```

`subject.id` becomes the literal service name. `subject.content.environment.id` supplies the environment. `subject.content.artifactId` supplies the artifact and the default version. Set `customData.version` to match the application when it differs. `customData` also accepts `serviceNamespace`, `rollback` and the native Git and pipeline fields. The status is always `SUCCESS`. Report failures and other transitions with native JSON or a non-CDEvents CloudEvent. Keep identity, environment, artifact and status out of `customData`.

For a structured CloudEvent wrapper, put this entire object in `data`. Match the outer `id`, `source`, `type` and `time` to the context's `id`, `source`, `type` and `timestamp`, and set the outer `subject` to `subject.id`.

## Follow an alert to a revision

In **Alert Center**, choose **Investigate** beside the alert name. In a group, select the record by instance, time and ID. Expand the row to see related resources or the current monitor. An investigation opens one hour before the individual trigger and ends 15 minutes after it. A shared link keeps its original time range. A record without a usable time still has details.

1. Start with the current status above the **Investigation window**. For a firing alert, the duration runs from the trigger to the last confirmed status check. The latest collection for a linked monitor comes from the last 15 minutes. Its time, metric set and outcome can differ from the earlier checks under **Monitor checks**. A successful collection alone does not resolve an alert. If the update fails, use the last confirmed time and refresh to check again. Refreshing keeps the selected time range for logs, traces, monitor checks and changes.
2. Check the closest error sample. **Open error log** takes you to that exact record. **Open matching trace** requires a single match by Trace ID and service in the sample. An available Span ID can focus the span. The timing alone cannot establish that a service error came from the monitor request.
3. Check **Releases & changes**. The summary selects the latest successful deployment at or before the trigger only when its timestamp is unique. Compare that version with the one on the error log. The chart shows service traffic across versions, with separate markers for deployments and the alert. **Other requests** covers the remaining requests in the same service and comparison window. The version summary can offer a failed request trace when the error log has no matching trace for that version.
4. When logs confirm the running revision and a sampled error or elevated error rate points to the version, choose **Find suspect commit**. This opens the version's error issues above the deployment history. Check the stack line, last edit and deployed commit separately. The pipeline link opens the original run. If no issue shortcut is available, choose **View service changes**, select a release and check its signals.
5. Switch between signal tabs for other samples. The page keeps up to 100 logs and 50 traces nearest the trigger by log timestamp and trace start. A matching trace can fall outside this sample. Open a log row with a click or Enter. **Back to alert investigation** returns to the same alert and time window.

For a resolved alert with consistent timestamps, the error shortcuts and version comparison stop just before recovery. Counts spanning recovery may be omitted. The alert page hides the service trend if it includes time beyond that cutoff. **View service changes** keeps the original window for the timeline, log list and rollback review. Select a different deployment for the full comparison, then use **Back to deployment at alert time** to restore the selection.

The selected log or span shows the runtime version, repository and revision from its own resource. A commit link requires a matching revision observed on that signal and an approved repository. A revision observed only on traces cannot verify a log.

For the pipeline link, HertzBeat looks up the last successful deployment at the log timestamp or span start. This includes rollbacks and repeat deployments. The service, namespace, environment, version, repository and full SHA must match. Both the pipeline and run URL must be confirmed. Incomplete deployment data, tied timestamps or a sample in the cutover millisecond hide the link. If identical versions and revisions were running concurrently, check which instance served the request.

Even without enough traffic for an error-rate comparison, **Failed / total requests for this commit in the window** can open a failed trace. Counts cover the version, repository and commit across the window. The sample must also fall strictly after the selected deployment and before the next success. When one version refers to multiple commits, use the verified pipeline link to check the build.

## Adjust the investigation window

Open **Investigation window**. Choose how far back to look before the trigger. Presets end 15 minutes after the trigger. Enter exact times in the displayed time zone and choose **Apply** to adjust both ends. For a firing alert, **Until now** captures the current time as the end. The trigger must be inside the selected interval, which can span up to 24 hours. Browser Back restores the previous selection.

Drag across the chart to zoom. The highlight includes the alert trigger. Press Esc before releasing to cancel, or choose **Reset range** after zooming. The selected measure stays on screen. Click **Change timeline** to collapse the graph and keep the change count visible.

For example, a deployment at 20:36 can precede a 21:06 alert by half an hour. A window beginning at 20:51 excludes the deployment marker. The latest successful deployment before the window can still appear below the chart. Choose **Include in timeline** to extend the start and include up to 15 minutes of earlier activity. If the two times are too far apart, **View deployment window** opens the release in the service view. A successful deployment close to the alert does not establish the cause.

Select the change count or a marker to inspect releases alongside the alert. The count covers the selected range. The history labels any preceding release separately. Select another record to check its version, deployed commit, verified pipeline and any available Git comparison. Choose **View deployment** to continue in the service view, or press Esc to return to the alert.

## Interpret the timeline

- The page selects the latest success at or before the alert time, or the window end when there is no alert. If multiple successes share that millisecond, select a record yourself, even when the version tags match. Select another marker or history row to inspect a failure or rollback. `previous` is the last successful delivery API event strictly before the window. If several successes share that timestamp, the API omits the preceding release. Expand the window to inspect those events.
- Expand an entry in **Observed versions** to see which signals reported each `service.version`. The API merges `traces`, `logs` and `metrics` in `versions[].signals`. `firstSeen` and `lastSeen` bound the observations in the window. `revisions` lists the observed repository and SHA pairs with their own `signals`. Rolling deployments can have overlapping versions.
- A repository and revision form a candidate only when observed on the same resource. If a deployment and telemetry disagree about the SHA for a version, both candidates remain visible. Automatic Git comparison is suppressed. Verify the artifact and source revision before attributing an incident to a change.
- `trend` covers observed SERVER spans for the selected service deployment across versions. Each occupied bucket has `time` (start in milliseconds), `requests`, `errors` and optional `latencyP95Ms`. The step is `max(1, ceil((end - start) / 24))` ms from `start`. The inclusive end can produce a 25th point. Leave gaps empty and missing latency unknown.
- GreptimeDB OTLP logs with an event name matching either supported CDEvents type appear separately in `deployments`. They use the same resource identity, optional `service.version` and log attribute `log.record.uid`. Reporting the same rollout through logs and the delivery API can produce two markers. Deployment log markers alone do not count as runtime version observations.
- The page supports windows up to 24 hours. The changes API accepts up to 30 days, inclusive of both bounds. It returns up to 100 newest in-window delivery events. A `truncated` result may also reflect limits on candidate identities or other evidence. Narrow the window or query an exact deployment.

### Compare two releases

Start with **Before and after deployment**. Select a success with an unambiguous preceding deployment. Each interval counts inbound requests until the next success, even when the version label is reused. Failed or cancelled builds do not end an interval. Each cutover millisecond is excluded.

Choose **Compare versions**, then select a **Baseline version** and a **Comparison version**. Check version totals, endpoint changes and observed error types. The action needs two distinct versions observed in traces in the same window. Version labels for comparison are limited to 128 characters. A version found only in logs or metrics still appears under **Observed versions**. Request totals and latency require SERVER spans.

The comparison prefers the previous successful deployment of a different version as the baseline when both versions have trace data. Otherwise, check the two selectors before interpreting the results. You can inspect both commits individually when the corresponding revisions are unambiguous and trusted.

**View Git diff** is available for GitHub and GitLab when the result is complete and each version resolves to one distinct full SHA in the same confirmed repository. The direction is baseline → comparison (`baseline..comparison`). For a rollback, compare the failing deployment to the restored deployment. On any host, use `git diff BEFORE_SHA AFTER_SHA` locally with the full SHAs in that order.

If metrics are missing from `signals`, check that the metric series retains `service_version` and the matching service, namespace and environment labels. For revision evidence, the same sample must also retain `vcs_repository_url_full` and `vcs_ref_head_revision` or `git_commit_sha`.

### Verify a rollback

In **Releases & changes**, select the successful rollback or the success immediately before it. **Rollback verification** needs consecutive, unambiguous delivery records for the same service identity and a complete window. The restored event must report `rollback: true`.

- Compare **failed / total service requests** for **Baseline** (the preceding success, if available), **Before rollback** and **After rollback**. Each interval stays inside the selected window, starting 1 ms after its deployment and ending 1 ms before the next success or at the window end. The millisecond of each cutover is excluded from both intervals.
- `requestGroups` counts deduplicated SERVER spans. Check the version, repository and full SHA for the target, previous deployment, other commits and unattributed requests. CLIENT and INTERNAL spans can establish that a build was seen but do not count as inbound traffic. Follow **Open trace for failed request** on the affected group. If requests still reach the pre-rollback build, check routing and running instances.
- Each group contains `requests`, `errors` and an optional failed `sample` with `traceId`, `spanId` and `sampleTime` in milliseconds. The response includes up to 100 groups. A clean observation requires traffic, a complete result, group totals matching `trend`, all requests matching the rollback target and no observed errors. Check sampling and window bounds for no traffic, mixed builds, short intervals or truncation.
- **Rollback digest matches baseline** means the baseline and rollback events report the same version, repository, SHA and `sha256:` digest with 64 lowercase hexadecimal digits. Verify the actual artifact in CD. In **Alert investigation**, check **Resolved at** separately. **Time to resolve** runs from the alert trigger to its recorded resolution, independently of the rollback.

## Investigate errors in one version

For a successful deployment with observed logs, choose **Find suspect commit**. One matching issue opens directly. If several issues match, select the one whose error and stack trace correspond to the failed request.

When a link from an alert opens one issue, **View error sample** takes you to the original log. Return to the service to resume the issue. To check the rollback instead, close the details with **Esc** or **Close**. You can now follow a failed trace and return to the selected deployment without reopening the issue.

You can also open **Related evidence → Logs → Error issues**. Check the **Release** filter against the selected version. This panel filters error records by the resource's `service.version`. Without a version, or if the version exceeds the panel's 256-character limit, check the filter before interpreting the results. Other service findings can cover the whole window.

**Suspect commit** in the issue details uses the first retained occurrence of the issue, which may predate the selection. To enable line attribution, an administrator must separately provide Git and a trusted, complete local repository of the original application on the HertzBeat server. Confirming a web link does not clone, update or authorize a local repository.

Choose **View error sample** to inspect the original error. Open the stack line at the deployed SHA. The candidate SHA identifies the last edit to that line. **View Git diff** compares the previous distinct successful version to the selected one. Check the labels because the candidate can predate both.

For a code link, confirm the repository and match one revision to logs for the selected release. Within the time window, the first filtered occurrence must match the first retained error used for the source lookup to the nanosecond. Check the original sample if the version, repository, path or commit does not match.

If the first error predates the current window, the line and commit links remain available only when the server identifies the exact same successful deployment immediately preceding the window. Its source, event ID, version, repository and full SHA must match. The first error in the selected window must still belong to that deployment. Any intervening success, even a repeat of the same commit, invalidates the link. The error must follow the cutover millisecond.

Choose **Review from deployment time** to include the deployment in a window of up to 24 hours and check the baseline. The end time, alert time and time zone stay fixed. Use browser Back to restore the short window.

Run `git --no-lazy-fetch --version` as the HertzBeat service user to check that its Git installation supports local-only history lookup.

Merge a binding like this into the server configuration. Replace `default` with the authenticated workspace ID. The source is the log source kind, usually `external`, independent of the CI event's `source`.

```yaml
hertzbeat:
  logs:
    suspect-commits:
      repositories:
        - workspace: "default"
          source: external
          namespace: shop
          service: checkout
          environment: prod
          repository-url: https://git.example.org/acme/shop
          path: /srv/git/shop
          runtime-root: /app
          source-directory: services/checkout
```

- A workspace, log source, namespace, service and environment can map to several repositories. Give each binding a distinct `repository-url` and report `vcs.repository.url.full` on the original error resource. One normalized URL must match. Missing, conflicting or duplicate matches leave the repository unresolved. A single binding without a URL supports local line lookup only.
- A configured `environment` must match exactly. Omitting it allows lookup across environments, which can overlap a specific binding. For deployment comparison, missing matches only missing.
- Use an absolute path to a read-only, complete local repository. Maintain its history separately. The deployed commit must be reachable from `HEAD`. Set `repository-url` to its trusted HTTPS root for deployment comparison.
- For Python or unminified JavaScript, `/app/pay.py` in a stack trace maps to `services/checkout/pay.py` in this example. For Java, set `source-directory` to the package root, such as `services/checkout/src/main/java`.
- Keep a unique `log.record.uid`, `service.version`, full lowercase deployment SHA and a stack with file and line (for example `exception.stacktrace`). The original log must resolve uniquely at the recorded nanosecond. The candidate is the most recent eligible edit to a stack line in the 90 days before that error.

### Check the failing line against the previous deployment

For `external` logs, HertzBeat takes the two most recent successful delivery events at or before the first error's millisecond in the same workspace, service, namespace and environment. Neither may be a rollback or tied with another success at its millisecond. The latest version and SHA must match the log. Both events, `repository-url` and the log's `vcs.repository.url.full` must identify the same normalized repository.

Use full SHAs. The deployed commit must descend from the baseline and include the candidate in its history. Both trees need a regular file at the same path. The page checks that the selected event was the latest success at the first error and verifies both events’ sources, IDs and revisions. Use **Copy git diff command** to get `git diff BASELINE_SHA DEPLOYED_SHA` for local review.

| Result | What it establishes |
| --- | --- |
| `existing` | The baseline history contains the candidate commit. Its line may have changed again. |
| `changed` | The candidate is absent from baseline history and the deployed stack line falls within the diff. |
| `unchanged` | The candidate is absent from baseline history but the deployed line falls outside the diff. |

A candidate can appear without a comparison. Missing evidence leaves the cause open. Test the failing input before attributing the incident.

Expand the release commits to distinguish the last edit to the reported line from the deployed commit. `comparison.range.commits` lists up to 20 non-merge commits in `BASELINE_SHA..DEPLOYED_SHA` in Git topological order, newest first. `truncated` indicates more commits. Use the full SHAs or verified native links. If the range is missing, the line and comparison can still be available. Nearby commits in a source directory are separate from the release range.

### Reproduce a free shipping failure

1. In an isolated build, try `Quote.calculate("ZONE2", 500)` and `Quote.calculate("LOCAL", 500)`. For 500 g, the baseline returns 455 cents and zero respectively. A patch adds `(listCents - payableCents) * 100 / listCents`. The ordinary case still passes. A later, unrelated commit becomes the deployed revision.
2. Replay both inputs against the patch and the release. Only `LOCAL` throws `ArithmeticException` at `Quote.java:10` because the list price is zero. Reverse only the percentage patch in a test build of the release, keeping the later change. Both inputs now succeed.
3. Restore the pinned baseline artifact by digest through CD. Replay both requests and check the reported digest, running SHA, segmented request counts and original alert resolution.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| HTTP 400, 413 or 415 | Check field types, envelope, request size and content type. Remove query parameters and binary headers. Use the provider's clean HTTPS web URL. |
| HTTP 401 or 403 | Check the bearer token, expiry, role, scope and authenticated workspace. An OTLP ingestion token cannot post delivery events. |
| Delivery POST returns 409 or 503 | For 409, compare the saved file to the original. For 503, restore storage availability and resend the same file. |
| No record or wrong environment | Check the workspace, milliseconds, time zone and all identity dimensions. Use the exact GET above. For an incomplete alert identity, use `resolve=true` with `serviceName`, then query the chosen candidate without `resolve`. |
| `ambiguous` or `unbound` | No release was selected. Pick the matching deployment or repair duplicate registrations, assignments and bindings. For a registered service use `entityId` with only known OTel hints. For a monitor use `monitorId` alone with a single active service binding and consistent labels and annotations. |
| Runtime observations unavailable | `telemetry: unavailable` can coexist with deployment history or partial evidence. Check GreptimeDB and the exporter. Check traffic, sampling and resource attributes when the query succeeds with no versions. |
| Missing link or version diff | Check the entity, confirmed host, pipeline ID, path and full SHA. GitHub and GitLab can link to a direct comparison. For Gitea or another Git host, compare locally. |

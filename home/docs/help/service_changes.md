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
export OTEL_RESOURCE_ATTRIBUTES='service.namespace=shop,deployment.environment.name=prod,service.version=1.8.4,vcs.repository.url.full=https://github.com/acme/shop,vcs.ref.head.revision=0123456789abcdef0123456789abcdef01234567'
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

Save the following as `event.json`. The example uses **25 December 2026 at 01:00 UTC** and illustrative URLs and IDs. Use a test workspace for the fixed example. Report the actual deployment time, revision and version for a real rollout.

```json
{
  "eventId": "checkout-prod-87-1-SUCCESS",
  "source": "/github/acme/shop",
  "time": 1798160400000,
  "serviceName": "checkout",
  "serviceNamespace": "shop",
  "environment": "prod",
  "version": "1.8.4",
  "status": "SUCCESS",
  "rollback": false,
  "repositoryUrl": "https://github.com/acme/shop",
  "commitSha": "0123456789abcdef0123456789abcdef01234567",
  "pullRequest": "42",
  "pipelineId": "github-checkout-prod",
  "runUrl": "https://github.com/acme/shop/actions/runs/87",
  "jobUrl": "https://github.com/acme/shop/actions/runs/87/job/197",
  "artifact": "registry.example.com/shop/checkout:1.8.4"
}
```

Save this sender as `ci/send-hertzbeat.sh`. It requires Bash, curl and jq. It reads the bearer token from `HERTZBEAT_TOKEN` and posts one file to `POST /api/delivery/events`. Supply the base URL from trusted configuration. Use no query parameters.

```bash
#!/usr/bin/env bash
set +x
set -euo pipefail
: "${HERTZBEAT_URL:?}" "${HERTZBEAT_TOKEN:?}" "${1:?event file required}"
printf 'Authorization: Bearer %s\n' "$HERTZBEAT_TOKEN" |
  curl --disable --proto '=https' --fail --silent --show-error \
    --connect-timeout 5 --max-time 20 --retry 3 \
    --header @- --header 'Content-Type: application/json' \
    --data-binary "@$1" "${HERTZBEAT_URL%/}/api/delivery/events" |
  jq -e '.data | select((.eventId | type) == "string" and (.duplicate | type) == "boolean")'
```

Have your secret manager export `HERTZBEAT_TOKEN`. Replace the example host, then submit the same file twice.

```bash
export HERTZBEAT_URL=https://hb.example.com
bash ci/send-hertzbeat.sh event.json
bash ci/send-hertzbeat.sh event.json
```

Both requests return HTTP 200. The sender prints the response's `data` object. For a new event, `eventId` matches the file and `duplicate` is `false`. An identical replay returns `duplicate: true` and leaves one record.

**Keep the original file for retries.** HertzBeat identifies an event by workspace, `source` and `eventId`. Changing normalized data under the same key, even just `time` or `status`, returns HTTP 409. Give each service, environment, deployment attempt and status transition a distinct ID. A rollback gets a new ID, the version being restored and `rollback: true`.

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
2. Open **Manage links** and verify the entity ID, linked monitors and last delivery event. Under **Add repository**, select GitHub or GitLab and enter the HTTPS repository root. In a monorepo, enter one relative path or glob per line, such as `services/checkout/**`. Leave it blank for the whole repository.
3. Under **Add pipeline**, set the pipeline ID to `github-checkout-prod` and the trusted base URL to `https://github.com/acme/shop/actions/runs`. Save, reopen the event and check its repository, commit, pull request and run links.

Confirm only URLs you control or have verified. These settings apply to **all deployments of the entity**. Give different pipelines distinct IDs and use the narrowest base path that covers their runs. Catalog suggestions and pipeline fingerprints require review and confirmation. Sending an event or importing a catalog definition cannot grant link trust. Removing a link keeps the history.

- **Repository links** require a matching confirmed repository. GitHub uses `owner/repo`. GitLab supports subgroups. Both support enterprise hosts. A full 40- or 64-character commit SHA enables a commit link. `pullRequest` links to a GitHub PR or GitLab MR.
- **Pipeline links** require an exact `pipelineId` match. Each of `runUrl`, `jobUrl` and `deploymentUrl` must equal the trusted base or start with that base followed by `/`. A sibling such as `/actions/runs-other` fails this check.
- **URL rules** apply even to unconfirmed event fields. Use absolute HTTPS URLs up to 2,048 characters. Omit credentials, queries, fragments, percent escapes, empty path segments, `.` and `..`. Use letters, digits, `.`, `_`, `-` and `~` in pipeline path segments. Prefer canonical repository URLs without a trailing slash or `.git`. HertzBeat constructs links locally and does not fetch source code or validate a remote revision.

### Automate the settings

First read `GET /api/entities/{entityId}/code-locations`. Send only `locations` and `pipelines` to `PUT` on the same path. **Both arrays replace the saved lists.** Merge with the latest settings and preserve existing location IDs. Omit `id` for a new repository. The following body is for an entity with no other links.

```json
{
  "locations": [
    {
      "provider": "github",
      "repositoryUrl": "https://github.com/acme/shop",
      "paths": ["services/checkout/**"]
    }
  ],
  "pipelines": [
    {
      "id": "github-checkout-prod",
      "url": "https://github.com/acme/shop/actions/runs"
    }
  ]
}
```

Each entity supports up to 32 unique repositories and 32 pipelines with unique IDs. Each repository needs a `paths` array with up to 32 relative patterns of at most 512 characters each. Use `[]` for the entire repository. To remove a repository independently, use `DELETE /api/entities/{entityId}/code-locations/{locationId}`. To remove a pipeline, omit it from the replacement list.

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

The first example uses this format. Omit unused fields. Unknown native keys, duplicate keys, blank strings, leading or trailing whitespace and control characters are rejected.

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

In **Alert Center**, choose **Investigate** beside the alert name. For a group, choose the matching record by instance, time and ID. The investigation opens 15 minutes on either side of that record’s alert time. A record without a usable alert time remains available under details.

1. Check the service, namespace, environment, time zone and alert time. For a unique match the summary shows the last successful deployment at or before the alert. If several deployments match, use **View service changes** and select the right one.
2. When a version stands out, check the failed request count and total. **Other requests** means the remaining requests in the same service scope and time window. A rollback can put a healthy version back in service while the window still contains failures from a different version.
3. Choose **Open trace for failed request** when available. Check the failed span's version, repository and commit against the deployment. The span can link to a commit when the same version and revision pair is confirmed by trace observations and the repository is trusted. Choose **Back to releases & changes** to continue with the same window.
4. Check the linked monitor's last collection at or before the alert and compare the metrics, traces and logs. A check measures the service's availability. Use the telemetry and the delivery record to identify the running code. If you switch to a different deployment, choose **Back to deployment at alert time** to restore the original selection.

## Interpret the timeline

- The page selects the latest success at or before the alert time, or the window end when there is no alert. If multiple successes share that millisecond, select a record yourself, even when the version tags match. Select another marker or history row to inspect a failure or rollback. `previous` is the last successful delivery API event strictly before the window. If several successes share that timestamp, the API omits the preceding release. Expand the window to inspect those events.
- Expand an entry in **Observed versions** to see which signals reported each `service.version`. The API merges `traces`, `logs` and `metrics` in `versions[].signals`. `firstSeen` and `lastSeen` bound the observations in the window. `revisions` lists the observed repository and SHA pairs with their own `signals`. Rolling deployments can have overlapping versions.
- A repository and revision form a candidate only when observed on the same resource. If a deployment and telemetry disagree about the SHA for a version, both candidates remain visible. Automatic Git comparison is suppressed. Verify the artifact and source revision before attributing an incident to a change.
- `trend` covers observed SERVER spans for the selected service deployment across versions. Each occupied bucket has `time` (start in milliseconds), `requests`, `errors` and optional `latencyP95Ms`. The step is `max(1, ceil((end - start) / 24))` ms from `start`. The inclusive end can produce a 25th point. Leave gaps empty and missing latency unknown.
- GreptimeDB OTLP logs with an event name matching either supported CDEvents type appear separately in `deployments`. They use the same resource identity, optional `service.version` and log attribute `log.record.uid`. Reporting the same rollout through logs and the delivery API can produce two markers. Deployment log markers alone do not count as runtime version observations.
- The page supports windows up to 24 hours. The changes API accepts up to 30 days, inclusive of both bounds. It returns up to 100 newest in-window delivery events. A `truncated` result may also reflect limits on candidate identities or other evidence. Narrow the window or query an exact deployment.

### Compare two releases

Choose **Compare versions**, then select a **Baseline version** and a **Comparison version**. Check version totals, endpoint changes and observed error types. The action needs two distinct versions observed in traces in the same window. Version labels for comparison are limited to 128 characters. A version found only in logs or metrics still appears under **Observed versions**. Request totals and latency require SERVER spans.

The comparison prefers the previous successful deployment of a different version as the baseline when both versions have trace data. Otherwise, check the two selectors before interpreting the results. You can inspect both commits individually when the corresponding revisions are unambiguous and trusted.

**View Git diff** additionally requires one unambiguous full SHA per version, different SHAs in the same confirmed repository and an untruncated result. The link compares the two deployed revisions directly (`baseline..comparison`). To check a rollback, select the version in use just before the rollback as the baseline and the restored version as the comparison. You can compare version performance even without a Git link.

If metrics are missing from `signals`, check that the metric series retains `service_version` and the matching service, namespace and environment labels. For revision evidence, the same sample must also retain `vcs_repository_url_full` and `vcs_ref_head_revision` or `git_commit_sha`.

## Investigate errors in one version

For a successful deployment with observed logs, choose **Find suspect commit**. One matching issue opens directly. If several issues match, select the one whose error and stack trace correspond to the failed request.

You can also open **Related evidence → Logs → Error issues**. Check the **Release** filter against the selected version. This panel filters error records by the resource's `service.version`. Without a version, or if the version exceeds the panel's 256-character limit, check the filter before interpreting the results. Other service findings can cover the whole window.

**Suspect commit** in the issue details uses the first retained occurrence of the issue, which may predate the selection. To enable line attribution, an administrator must separately provide Git and a trusted, complete local repository of the original application on the HertzBeat server. Confirming a web link does not clone, update or authorize a local repository.

Open the file at the deployed revision and check the stack frame against the candidate commit that last changed that line. When **View Git diff** appears beside the candidate, check both version labels. The link compares the previous distinct successful version with the selected deployment. If both already contain the change, check the inputs, configuration and dependencies.

Code links require a confirmed repository, a unique revision corroborated by logs for the selected release, and the same first occurrence in the filtered results. If an earlier occurrence falls outside the filter, inspect that original sample separately.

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
          path: /srv/git/shop
          runtime-root: /app
          source-directory: services/checkout
```

- Map each workspace, source, namespace and service to one repository. Use an absolute path readable by the server. Maintain its history separately. The deployed revision must be available and reachable from `HEAD`. Shallow clones are unsupported.
- For Python or unminified JavaScript, `/app/pay.py` in a stack trace maps to `services/checkout/pay.py` in this example. For Java, set `source-directory` to the package root, such as `services/checkout/src/main/java`.
- Preserve a unique `log.record.uid`, the release, an unambiguous full lowercase deployment SHA on the log resource, and a stack with a file and line, for example in `exception.stacktrace`. The candidate is the most recent eligible change to a stack line within 90 days before the first error. Verify it against the original error before drawing conclusions.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| HTTP 400, 413 or 415 | Check field types, envelope, request size and content type. Remove query parameters and binary headers. Use the provider's clean HTTPS web URL. |
| HTTP 401 or 403 | Check the bearer token, expiry, role, scope and authenticated workspace. An OTLP ingestion token cannot post delivery events. |
| Delivery POST returns 409 or 503 | For 409, compare the saved file to the original. For 503, restore storage availability and resend the same file. |
| No record or wrong environment | Check the workspace, milliseconds, time zone and all identity dimensions. Use the exact GET above. For an incomplete alert identity, use `resolve=true` with `serviceName`, then query the chosen candidate without `resolve`. |
| `ambiguous` or `unbound` | No release was selected. Pick the matching deployment or repair duplicate registrations, assignments and bindings. For a registered service use `entityId` with only known OTel hints. For a monitor use `monitorId` alone with a single active service binding and consistent labels and annotations. |
| Runtime observations unavailable | `telemetry: unavailable` can coexist with deployment history or partial evidence. Check GreptimeDB and the exporter. Check traffic, sampling and resource attributes when the query succeeds with no versions. |
| Missing link or version diff | Verify the entity, confirmed URL, pipeline ID and full SHA. For a Git diff, choose two trace-observed versions with complete results and a single unambiguous, distinct revision each in the same confirmed repository. |

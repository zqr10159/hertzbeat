# Linux telemetry acceptance

This suite extends [Hybrid Collector Release Gate](../../.github/workflows/hybrid-collector-release.yml).
Run it on a candidate containing the Linux wizard, its SDK examples, the
matching runtime manifest and the release tests. A test-only branch based on
older product code should report `blocked-version`. Keep the branch in draft
until its product prerequisites are available. Never overlay another ref,
replace the runtime or use a deployed server to get a green check.

## Run the gate

Relevant pull requests run the critical group on both native runners. Each
job checks out the exact PR head SHA. For release verification use the full
matrix on the candidate ref in `apache/hertzbeat`. The ref must contain this
workflow. The workflow also accepts a same-repository `workflow_call`.

```sh
gh workflow run hybrid-collector-release.yml --repo apache/hertzbeat \
  --ref "$CANDIDATE_REF" -f gate=linux-telemetry
gh run list --repo apache/hertzbeat --workflow hybrid-collector-release.yml \
  --commit "$CANDIDATE_SHA"
gh run watch "$RUN_ID" --repo apache/hertzbeat --exit-status
gh run download "$RUN_ID" --repo apache/hertzbeat \
  --name "linux-telemetry-results-$CANDIDATE_SHA" --dir "$RUN_ID"
```

The separate `packages` option keeps the existing packaging checks. Those
checks supply no ingestion evidence. This suite uses native processes and
verified archives without container images or CPU emulation. It has no
deployment, publishing or repository write step.

For local contract checks run these commands from the repository root.

```sh
python3 -B -m unittest discover -v -s e2e/release
python3 -B e2e/release/plan.py critical
python3 -B e2e/release/plan.py full
python3 -B e2e/release/plan.py coverage > /tmp/hertzbeat-telemetry-matrix.json
```

`plan.py` assigns every source, recipe, signal, target and architecture.
Its unexecuted matrix is a test plan. Only `proof.py aggregate` reads the
actual evidence. It checks each job against the native build artifact and
reports missing, mismatched, skipped and incomplete evidence.

For GreptimeDB, the embedded JRE, Contrib and the standalone Linux tools,
`downloads.json` records both the archive checksum and the SHA-256 of the
executable in that archive. When updating a release, check the official
archive digest first, then hash its executable for each supported CPU.
The evidence reader compares the process to this second checksum and
checks SDK and agent versions separately. Reading an archive on another
CPU provides no runtime evidence for that architecture.

## Scope

M, L and T mean metrics, logs and traces. Each active case runs twice with
fresh browser contexts, tokens and service identities. The runs use the
wizard's Linux host (`vm`) guides. The UI may offer additional deployments.
Docker and Kubernetes require separate tests before any support decision.

The directory and each copied guide must agree with the signal levels for
the selected platform. Django and Flask still advertise metrics and traces
with preview logs. Their auto-instrumentation requires prerelease Python
packages, so even a successful run records all three as compatibility
evidence only. A log promotion or a missing preview signal fails the check.

| Group | Path and exercised operations | Signals | Native Linux runners |
| --- | --- | --- | --- |
| critical | Java starts the packaged Go child. Send HTTP, recover the child, send gRPC, then restart the package | M L T | amd64 and arm64 |
| critical | Host metrics and a local Prometheus endpoint, including an empty and an unreachable scrape target | M | amd64 and arm64 |
| critical | File log delivery, offline append, persisted offsets, no duplicates, permission denial and recovery | L | amd64 and arm64 |
| critical | Reject unsupported platform and deployment combinations during render and detection | control | amd64 and arm64 |
| negative | No traffic, partial results, incorrect scope or time, revoked token, unreachable endpoint, desktop and narrow directory navigation | control | amd64 and arm64 |
| external | Standalone Contrib, then telemetrygen directly to the server, each over HTTP and gRPC | M L T | amd64 and arm64 |
| web | Java JAR and Spring Boot, Node.js and Express, each over HTTP and gRPC | Java M L T, Node M T | amd64 and arm64 |
| application | ASP.NET Core and Go SDK over HTTP and gRPC | M L T | amd64 and arm64, L preview on amd64 |
| php | PHP with PSR-18 and Laravel over HTTP and gRPC | T | amd64 and arm64 |
| python | Django and Flask with upstream prerelease auto-instrumentation | M L T | amd64 and arm64, compatibility only |
| logs | NGINX access logs through Hybrid, Vector archive installation and restart, Linux PowerShell working set | NGINX L, Vector L, PowerShell M | arm64 |
| relay | Syslog, Fluent Bit, Fluentd and a Logstash JVM through a separate Contrib exporter over HTTP and gRPC | L | arm64 |
| ruby, rust, cpp, swift | Compile or run the wizard example with its actual SDK over HTTP | M L T | arm64 |
| swift | Header-free Swift SDK to loopback Contrib with a separate authenticated server exporter | M L T | arm64 |
| ui-signals | Create a monitor and dashboard, verify actual samples, follow an order through logs, trace and chart, filter by a measured HTTP 503, reload and remove the filter, check DST edits, service calls, topology pagination (26 distinct callers at 390px, resize and reload) and resource rollups | M L T | amd64 and arm64 |
| ui-alerts | Trigger an availability alert with a real HTTP 503, follow three scoped links, acknowledge and recover. Edit policies, receiver, template and disabled delivery rule | M L T | amd64 and arm64 |
| ui-settings | Session lock and logout, language and validation, credential rotation, concurrent shared variable edits, model provider and profile revisions, verification and revocation, navigation | control | amd64 and arm64 |
| ui-collector | Compare registration to the live child across restart, reject an unavailable gateway and apply core, file and Prometheus changes to one JVM | M L | amd64 and arm64 |
| elixir | Run the wizard example with its actual SDK over HTTP | T | arm64 |

The arm64-only recipes reject other targets in the current catalog.
`unsupported` checks those rejections on both CPUs. Extending a recipe to
amd64 requires its own native tool pins, positive tests and catalog update.
The generic SDK guide, kernel-dependent Go eBPF and non-Linux native installations receive
no positive result. Sending OTLP from a remote client does not verify a
Hybrid deployment on the client's platform.

### Interpreting browser evidence

The full matrix assigns a single case ID to each user journey. Inventory
discovery compares the registered Playwright tests with all planned IDs.
Each interaction group records assertions and the suite rejects skips, retries
and steps with no checks. The report distinguishes the SDK, external relay and
managed paths even when they use the same recipe. Only the Swift external
profile accepts a header-free client in this test. The downstream exporter
still needs the separate token generated by the wizard.

The operation groups exercise the packaged application. A loopback checkout
server handles seven purchases in two environments, including a real failure.
The sender measures request times and uses the managed OTLP listener.
The primary environment must yield five matching records in each signal.
For example, the log, selected span, copy result, service map and alert links
are checked against the workload's IDs or measured values. Resource tests
wait for one-minute GreptimeDB flow aggregates and check the resource ID.
The clipboard case disables the async writer to exercise Chromium's native
copy event and blocks one event before allowing the next user gesture.

The notification rule stays disabled. Model requests reach an isolated
HTTP fixture with a synthetic key. These checks cover the UI and local
adapter, with no external delivery, cloud model or subscription claim.
The test reads a revoked revision through the management API and confirms
the UI disables the corresponding connection test. All data stays in the
disposable installation. Visual inspection is outside the release matrix.

## Reproduce one complete group

Use a disposable native Ubuntu 24.04 machine, a fresh Git checkout, Node
22.24.0 and pnpm 10.9.0. Preparation downloads public packages and installs
test dependencies on the machine. Network and mount namespaces need
passwordless sudo. Use a non-root account. Leave enough temporary space for
the Maven and Go caches, the browser and the selected client. Set `arch`
to the actual host architecture. Keep the temporary directory private and
outside the checkout.

```bash
set -euo pipefail
umask 077
arch=arm64
group=critical
sha=$(git rev-parse HEAD)
root=$(mktemp -d)
run="local-$arch-$group-$(date +%s)"
export PLAYWRIGHT_BROWSERS_PATH="$root/browsers"
mkdir "$root/build" "$root/test"
bash e2e/release/build.sh "$root/build" "$arch" "$sha"
cp -a "$root/build/output" "$root/test/input"
bash e2e/release/prepare.sh "$root/test" "$arch" "$sha" "$group"
outcome=failure
bash e2e/release/isolate.sh "$root/test" "$arch" "$group" "$run" && outcome=success
python3 -B e2e/release/proof.py collect "$root/test" "$arch" "$group" "$sha" "$run" "$outcome"
```

Reuse `build/output` only within that candidate and architecture. Each group
needs its own fresh test directory and run ID. A filtered case list after
the run ID is useful for debugging but cannot satisfy the full group's
evidence check.

## Evidence and isolation

* The lock uses [Go 1.27.5](https://go.dev/dl/),
  [Core 0.167.0](https://github.com/open-telemetry/opentelemetry-collector/releases/tag/v0.167.0)
  with stable modules 1.73.0, [Contrib 0.167.0](https://github.com/open-telemetry/opentelemetry-collector-contrib/releases/tag/v0.167.0)
  and [GreptimeDB 1.3.2](https://github.com/GreptimeTeam/greptimedb/releases/tag/v1.3.2).
  Review `downloads.json`, client dependencies, the wizard templates and
  `versions.py` together when bumping a version. A checksum or build stamp
  mismatch fails the job.
* The test namespace exposes only loopback. Java, its Go child, local
  senders and the browser share that namespace. No listener overrides are
  needed. A private log mount supplies the actual paths used by the guides.
  Each job boots its own server, metadata store and GreptimeDB. It rejects
  escaped origins and surviving test tokens.
* The browser compares generated blocks and clipboard contents. Preparation
  caches public installation inputs before isolation. Inside the namespace,
  tests validate the copied commands, use the copied configuration and run
  the real tools. Each positive result requires a scoped receipt, matching
  rows from GreptimeDB, a click into Explore and the same data in the
  resulting query and rendered page. The runtime checks include the actual
  parent PID and four binary digests from the build, archive, installation
  and running executable.
* The short-lived `telemetry-input-*` artifacts contain the two assemblies
  and fresh runtime. For 14 days the build and test jobs retain version and
  digest records, case results, typed diagnostics, scoped SQL records,
  Explore query details, response hashes and masked screenshots. Keep raw
  local directories private. They can contain transient test credentials.
* Open `matrix.md` for case results, `matrix.csv` for source and signal
  coverage and `matrix.json` for machine-readable details. A successful
  critical run establishes only its own scope. A release decision requires
  complete full-run evidence for the specific platform, deployment,
  transport and signal. A compatibility pass alone never changes the UI.

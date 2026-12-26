---
id: service_changes_ci
title: Report deployments from CI/CD (2.0 alpha)
sidebar_label: CI/CD deployment templates
keywords: [HertzBeat, GitHub Actions, GitLab CI, Jenkins, Argo CD, CI/CD]
---

Choose one reporting job or controller per rollout, with access to the actual deployment outcome. Start with the [workspace, telemetry and link setup](./service_changes.md). A build or push alone does not establish what is serving traffic.

## One script for any CI/CD system

Put a reviewed, pinned copy of `script/ci/hertzbeat-delivery.sh` from the HertzBeat source tree at the same path in a trusted job workspace. Use Bash 4+, jq 1.6+, curl 7.58+ and either `sha256sum` or `shasum`. Use a fresh private directory that supports hard links for every attempt. The script publishes a complete file only after a successful write. Do not run unreviewed checkout code with deployment credentials.

At build time, record the application repository, version and full commit against the immutable artifact digest. After rollout, verify that digest and export `DEPLOYED_VERSION`, `DEPLOYED_COMMIT_SHA` and `DEPLOYED_ARTIFACT` from the matching release metadata. The shell examples use these inputs. Set `DEPLOYMENT_ID` to your deployment system's unique attempt ID. Replace the sample service, repository and producer identities.

### Prepare the event without a token

Run this step immediately after the rollout passes its checks. `prepare` writes one private native JSON file, refuses to overwrite a file and performs no network calls.

```bash
set -eu
export HB_SERVICE_NAME=checkout HB_SERVICE_NAMESPACE=shop HB_ENVIRONMENT=prod
export HB_SOURCE=/cd/main/checkout-prod HB_PIPELINE_ID=checkout-prod
export HB_ATTEMPT="${DEPLOYMENT_ID:?}" HB_STATUS=SUCCESS
export HB_REPOSITORY_URL=https://gitlab.example.org/acme/shop
export HB_VERSION="${DEPLOYED_VERSION:?}" HB_COMMIT_SHA="${DEPLOYED_COMMIT_SHA:?}"
export HB_ARTIFACT="${DEPLOYED_ARTIFACT:?}"
bash script/ci/hertzbeat-delivery.sh prepare delivery.json
```

| Inputs | Values |
| --- | --- |
| `HB_SERVICE_NAME`, `HB_SERVICE_NAMESPACE`, `HB_ENVIRONMENT` | Match `service.name`, `service.namespace` and `deployment.environment.name` exactly. If the app omits the namespace or environment, unset the corresponding variable. A missing dimension matches only a missing dimension. |
| `HB_VERSION`, `HB_REPOSITORY_URL`, `HB_COMMIT_SHA` | Match the deployed application's `service.version`, HTTPS repository root and full 40- or 64-digit hexadecimal revision. The script requires a full SHA for source links. |
| `HB_SOURCE`, `HB_PIPELINE_ID` | Stable producer path including the CI instance and project or job, and the stable pipeline ID used in **Manage links**. |
| `HB_ATTEMPT`, `HB_STATUS` | One attempt per actual rollout. Use `STARTED`, `SUCCESS`, `FAILED` or `CANCELLED` as each transition happens. Save each phase to a separate file. |

Optional inputs include the actual Unix time in milliseconds (`HB_TIME_MS`, defaults to now), `HB_ARTIFACT` (immutable reference without a URL scheme), `HB_ROLLBACK` (`true` or `false`, defaults to `false`) and `HB_PULL_REQUEST` (positive decimal PR or project-local MR number).

For **Rollback verification**, set `HB_ARTIFACT` on the baseline and rollback events to `sha256:` followed by 64 lowercase hexadecimal digits. Keep the full image reference in your release metadata. A tag or image URL cannot satisfy the digest check.

Set `HB_RUN_URL`, `HB_JOB_URL` and `HB_DEPLOYMENT_URL` only for [supported HTTPS paths](./service_changes.md#confirm-repositories-and-pipelines). Omit links with credentials, query strings, fragments, percent escapes or dot segments. Invalid links stop preparation. Confirm the Git host separately from CI. For the exact pipeline ID, each URL must equal the trusted base or start with that base followed by `/`.

### Archive, then send

Save only the JSON in private artifact storage. In a protected sending step, inject a short-lived `api-admin` token as `HERTZBEAT_TOKEN` and pin `HERTZBEAT_URL` to the trusted origin, for example `https://hb.example.org`. Use an ASCII DNS host or canonical IPv4 address and an optional port. No path, user info, query or fragment is allowed. The token grants broad admin access. Keep both settings outside branch-controlled inputs and use separate credentials for each environment.

```bash
bash script/ci/hertzbeat-delivery.sh send delivery.json
```

The script posts to `/api/delivery/events` over verified HTTPS, ignores curl configuration and proxies, and refuses redirects. It checks HTTP 200, response code 0, the exact event ID and a boolean `duplicate`. It prints only the acknowledgement. Keep shell tracing and verbose HTTP logs off.

## Jenkins deploying a GitLab project

Add this stage to a trusted Declarative Pipeline after a successful rollout. Supply the three `DEPLOYED_*` variables on the same agent. Store the token as a Jenkins **Secret text** credential named `hb-checkout-prod`. The [credentials binding](https://www.jenkins.io/doc/pipeline/steps/credentials-binding/) covers only the send step.

```groovy
stage('Report checkout deployment') {
  environment {
    HERTZBEAT_URL = 'https://hb.example.org'
  }
  steps {
    sh '''
      set -eu
      export HB_SERVICE_NAME=checkout HB_SERVICE_NAMESPACE=shop HB_ENVIRONMENT=prod
      export HB_SOURCE=/jenkins/main/checkout-prod HB_PIPELINE_ID=jenkins-checkout-prod
      export HB_ATTEMPT="${BUILD_NUMBER:?}" HB_STATUS=SUCCESS
      export HB_REPOSITORY_URL=https://gitlab.example.org/acme/shop
      export HB_VERSION="${DEPLOYED_VERSION:?}" HB_COMMIT_SHA="${DEPLOYED_COMMIT_SHA:?}"
      export HB_ARTIFACT="${DEPLOYED_ARTIFACT:?}" HB_RUN_URL="${BUILD_URL:?}"
      bash script/ci/hertzbeat-delivery.sh prepare "delivery-$BUILD_NUMBER.json"
    '''
    archiveArtifacts artifacts: "delivery-${env.BUILD_NUMBER}.json"
    withCredentials([string(credentialsId: 'hb-checkout-prod', variable: 'HERTZBEAT_TOKEN')]) {
      sh 'bash script/ci/hertzbeat-delivery.sh send "delivery-$BUILD_NUMBER.json"'
    }
  }
}
```

Confirm the GitLab repository `https://gitlab.example.org/acme/shop` and the Jenkins base `https://jenkins.example.org/job/checkout-prod` for `jenkins-checkout-prod`. [Build numbers](https://www.jenkins.io/doc/book/pipeline/jenkinsfile/#using-environment-variables) are local to a job. Use a distinct source for each controller and job. If a build deploys twice, include the rollout ID in both the attempt and filename. For encoded multibranch paths, omit `HB_RUN_URL`. Use `GIT_COMMIT` only when it identifies the application artifact that was deployed.

## GitLab CI

Add this block to the end of the protected `deploy-checkout-prod` job's `script` after deploying the current application project to `prod`. Set the three `DEPLOYED_*` variables from the deployed artifact. Use the [project web URL](https://docs.gitlab.com/ci/variables/predefined_variables/). Never copy `CI_REPOSITORY_URL`, which can contain a job token.

```bash
set -eu
export HB_SERVICE_NAME=checkout HB_SERVICE_NAMESPACE=shop HB_ENVIRONMENT="$CI_ENVIRONMENT_NAME"
export HB_SOURCE="/gitlab/main/$CI_PROJECT_ID" HB_PIPELINE_ID=gitlab-checkout-prod
export HB_ATTEMPT="$CI_PIPELINE_ID-$CI_JOB_ID" HB_STATUS=SUCCESS
export HB_REPOSITORY_URL="$CI_PROJECT_URL" HB_COMMIT_SHA="${DEPLOYED_COMMIT_SHA:?}"
export HB_VERSION="${DEPLOYED_VERSION:?}" HB_ARTIFACT="${DEPLOYED_ARTIFACT:?}"
export HB_RUN_URL="$CI_PIPELINE_URL" HB_JOB_URL="$CI_JOB_URL"
bash script/ci/hertzbeat-delivery.sh prepare delivery.json
```

Merge the event into that job's [artifacts](https://docs.gitlab.com/ci/jobs/job_artifacts/).

```yaml
artifacts:
  paths: [delivery.json]
  expire_in: 7 days
```

Add a separate sender in `.gitlab-ci.yml`. Match its rules to the deployment job. Protect both variables and scope them to `prod-reporter`, masking the token. The sender can be retried with the original artifact.

```yaml
send-checkout-event:
  stage: .post
  needs:
    - job: deploy-checkout-prod
      artifacts: true
  environment:
    name: prod-reporter
    action: verify
  rules:
    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH && $CI_COMMIT_REF_PROTECTED == "true"'
  script:
    - bash script/ci/hertzbeat-delivery.sh send delivery.json
```

For the example GitLab project, confirm `https://gitlab.example.org/acme/shop/-` for `gitlab-checkout-prod` to cover both pipeline and job paths. Set `HB_PULL_REQUEST` only when the project-local MR IID is known for the deployed commit.

## GitHub Actions

Append these steps to a protected deployment job on GitHub.com. Provide `DEPLOYED_*` through the job environment. Use a protected [variable](https://docs.github.com/en/actions/reference/workflows-and-actions/variables) for the destination and an environment secret for the token. Allow access to [artifacts](https://docs.github.com/en/actions/tutorials/store-and-share-data) only to trusted readers.

```yaml
- name: Record deployment
  shell: bash
  run: |
    set -eu
    export HB_SERVICE_NAME=checkout HB_SERVICE_NAMESPACE=shop HB_ENVIRONMENT=prod
    export HB_SOURCE="/github/main/$GITHUB_REPOSITORY" HB_PIPELINE_ID=github-checkout-prod
    export HB_ATTEMPT="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" HB_STATUS=SUCCESS
    export HB_REPOSITORY_URL="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY"
    export HB_VERSION="${DEPLOYED_VERSION:?}" HB_COMMIT_SHA="${DEPLOYED_COMMIT_SHA:?}"
    export HB_ARTIFACT="${DEPLOYED_ARTIFACT:?}"
    export HB_RUN_URL="$HB_REPOSITORY_URL/actions/runs/$GITHUB_RUN_ID"
    bash script/ci/hertzbeat-delivery.sh prepare delivery.json
- name: Preserve event
  uses: actions/upload-artifact@v4
  with:
    name: checkout-prod-${{ github.run_id }}-${{ github.run_attempt }}
    path: delivery.json
    if-no-files-found: error
    retention-days: 7
- name: Send deployment
  shell: bash
  env:
    HERTZBEAT_URL: ${{ vars.HERTZBEAT_URL }}
    HERTZBEAT_TOKEN: ${{ secrets.HERTZBEAT_TOKEN }}
  run: bash script/ci/hertzbeat-delivery.sh send delivery.json
```

For `github-checkout-prod`, confirm the expanded value of `$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs`. A rerun increments the run attempt. Generate a new event only if another rollout actually occurred.

## Argo CD Notifications

This example uses a [webhook service](https://argo-cd.readthedocs.io/en/stable/operator-manual/notifications/services/webhook/) and a [notification trigger](https://argo-cd.readthedocs.io/en/stable/operator-manual/notifications/triggers/) for one single-source Git Application in the `argocd` namespace. It sends a structured CloudEvent directly. The shell scripts are unnecessary.

**Check the revision first.** Use this template only if the synchronized Git revision is the deployed service's actual version. A separate GitOps repository often records a manifest revision. In that case obtain the matching application version from the release metadata or report from the deployment job instead. The template deliberately omits an application repository and commit.

1. Provision the `hb-prod-token` key in `argocd-notifications-secret` in the controller namespace using your secret manager. Restrict access to the secret, controller configuration and Application. Keep the token out of Git.
2. Merge these entries into the existing `argocd-notifications-cm`. Replace both HTTPS hosts and the controller identifier `main`. Keep the Application, service and environment mapping explicit.

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: argocd-notifications-cm
  namespace: argocd
data:
  service.webhook.hertzbeat: |
    url: https://hb.example.org
    headers:
      - name: Authorization
        value: Bearer $hb-prod-token
      - name: Content-Type
        value: application/cloudevents+json
  template.checkout-prod: |
    webhook:
      hertzbeat:
        method: POST
        path: /api/delivery/events
        body: |
          {
            "specversion": "1.0",
            "source": "/argocd/main/checkout-prod",
            "id": "checkout-prod-{{.app.status.operationState.finishedAt}}-{{.app.status.operationState.syncResult.revision}}-SUCCESS",
            "type": "org.example.deployment",
            "time": "{{.app.status.operationState.finishedAt}}",
            "datacontenttype": "application/json",
            "data": {
              "serviceName": "checkout",
              "serviceNamespace": "shop",
              "environment": "prod",
              "version": "{{.app.status.operationState.syncResult.revision}}",
              "status": "SUCCESS",
              "pipelineId": "argocd-checkout-prod",
              "deploymentUrl": "https://argocd.example.org/applications/argocd/checkout-prod"
            }
          }
  trigger.on-checkout-prod: |
    - when: >-
        app.metadata.namespace == 'argocd' &&
        app.metadata.name == 'checkout-prod' &&
        app.status?.operationState.phase == 'Succeeded' &&
        app.status.operationState.operation.sync?.dryRun != true &&
        app.status.operationState.finishedAt != nil &&
        app.status.sync.status == 'Synced' &&
        app.status.health.status == 'Healthy' &&
        app.status.operationState.syncResult.revision == app.status.sync.revision &&
        app.status.sync.revision matches '^[0-9a-f]{40}$'
      oncePer: app.status.operationState.finishedAt + ':' + app.status.operationState.syncResult.revision
      send: [checkout-prod]
```

Merge this subscription into the matching Application's metadata. Preserve other annotations.

```yaml
metadata:
  name: checkout-prod
  namespace: argocd
  annotations:
    notifications.argoproj.io/subscribe.on-checkout-prod.hertzbeat: ""
```

The trigger checks the application, rollout result, synchronization, health and 40-character revision. Confirm `argocd-checkout-prod` with the exact application URL `https://argocd.example.org/applications/argocd/checkout-prod`. For another environment, give it its own trigger, template, subscription and credential.

The completion timestamp and revision come from the same operation. `oncePer` limits repeat notifications during health changes. A later sync of the same revision has a different finish time. If your controller can complete identical syncs within one timestamp unit, supply a unique operation ID from your deployment system.

## Retry a saved event

For transient failures, curl retries up to three times using the same bytes. If the sender still fails, check the deployment separately. Retrieve the original private artifact, supply the same workspace's sending configuration and rerun **only** this command.

```bash
bash script/ci/hertzbeat-delivery.sh send delivery.json
```

HertzBeat deduplicates by workspace, source and event ID. The script hashes a JSON array of namespace, service, environment, pipeline ID, attempt and status. Replaying the same event returns `duplicate=true`. Reusing the key with different data, even a new timestamp, returns HTTP 409. Compare the stored event with the original file before taking further action.

For [structured CloudEvents 1.0 and CDEvents](./service_changes.md#event-formats), preserve the entire rendered JSON including its original ID and timestamp. `send` checks the receipt against `id` or `context.id`. Use CDEvents `service.deployed` only for success. Supply `customData.version` when the artifact ID differs from the runtime version. Do not regenerate an Argo CD event from a later Application state.

```bash
bash script/ci/hertzbeat-delivery.sh send rendered-event.json
```

## Report a rollback to an earlier artifact

Use the existing CD process to restore the previously verified artifact by digest. After checking the rollout, read the three `RESTORED_*` values from that artifact. Use a fresh job with a new `ROLLBACK_DEPLOYMENT_ID`, the actual producer and no stale URLs or timestamps. This example continues the generic deployment above.

```bash
set -eu
export HB_SERVICE_NAME=checkout HB_SERVICE_NAMESPACE=shop HB_ENVIRONMENT=prod
export HB_SOURCE=/cd/main/checkout-prod HB_PIPELINE_ID=checkout-prod
export HB_ATTEMPT="${ROLLBACK_DEPLOYMENT_ID:?}" HB_STATUS=SUCCESS HB_ROLLBACK=true
export HB_REPOSITORY_URL=https://gitlab.example.org/acme/shop
export HB_VERSION="${RESTORED_VERSION:?}" HB_COMMIT_SHA="${RESTORED_COMMIT_SHA:?}"
export HB_ARTIFACT="${RESTORED_ARTIFACT:?}"
bash script/ci/hertzbeat-delivery.sh prepare rollback.json
```

Archive `rollback.json`, then send it in the protected step.

```bash
bash script/ci/hertzbeat-delivery.sh send rollback.json
```

If rollback fails, report the actual outcome. If you rebuild from a revert commit, report the new commit and artifact. In [Rollback verification](./service_changes.md#verify-a-rollback), compare service errors and total requests before and after rollback. Check the runtime SHA and the original alert's resolution separately. A digest match only confirms that the reported values agree.

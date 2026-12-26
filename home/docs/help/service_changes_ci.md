---
id: service_changes_ci
title: Report deployments from CI/CD (2.0 alpha)
sidebar_label: CI/CD deployment templates
keywords: [HertzBeat, GitHub Actions, GitLab CI, Jenkins, Argo CD, CI/CD]
---

Use one reporting path per rollout. These examples report a successful production deployment of `shop/checkout`. Start with the [event, workspace and link setup](./service_changes.md). For GitOps, let the controller that observes the rollout report it. A commit, a successful build or a pushed image alone cannot confirm a deployment.

## Before you enable a template

- Run the reporting step immediately after the deployment has finished and passed your checks. Replace the example service, repository, pipeline, cluster and host names. Keep **one stable source per producer**. Include a server identifier in the source if several CI installations share a workspace.
- The examples use the full deployed Git SHA as `service.version`. If your application reports `1.8.4`, pass `1.8.4` as `HB_VERSION` and keep the actual source SHA in `HB_COMMIT_SHA`. Read both from the deployed artifact when it differs from the checked-out revision.
- Configure `HERTZBEAT_URL` as a trusted HTTPS origin, for example `https://hb.example.com`. Protect it like the secret because changing the destination could expose the token. Use a short-lived `api-admin` token in `HERTZBEAT_TOKEN`, restricted to a trusted runner and protected environment. Do not run unreviewed pull request code with this credential. Disable shell tracing and verbose HTTP logs.
- For staging, change the environment in the deployment and event, use a separate credential and pipeline ID, and confirm the corresponding URL in **Manage links**. Match `deployment.environment.name` exactly. Avoid two producers claiming the same deployment.

## Shared scripts for GitHub Actions, GitLab CI and Jenkins

Save the sender from the [setup guide](./service_changes.md) as `ci/send-hertzbeat.sh`. Save the following as `ci/make-hertzbeat.sh` in the same trusted checkout. Install Bash, curl and jq on the runner. Use a clean workspace per deployment.

```bash
#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
: "${1:?output file required}" "${HB_ENVIRONMENT:?}" "${HB_ATTEMPT:?}" "${HB_STATUS:?}"
: "${HB_SOURCE:?}" "${HB_VERSION:?}" "${HB_REPOSITORY_URL:?}" "${HB_COMMIT_SHA:?}"
: "${HB_PIPELINE_ID:?}" "${HB_RUN_URL:?}"
payload=$(jq -en '
  {
    serviceName: "checkout", serviceNamespace: "shop",
    environment: env.HB_ENVIRONMENT, source: env.HB_SOURCE,
    eventId: (["shop", "checkout", env.HB_ENVIRONMENT, env.HB_ATTEMPT, env.HB_STATUS] | join("-")),
    time: (if env.HB_TIME_MS then (env.HB_TIME_MS | tonumber) else (now * 1000 | floor) end),
    version: env.HB_VERSION, status: env.HB_STATUS,
    repositoryUrl: env.HB_REPOSITORY_URL, commitSha: env.HB_COMMIT_SHA,
    pipelineId: env.HB_PIPELINE_ID, runUrl: env.HB_RUN_URL, jobUrl: env.HB_JOB_URL
  } | with_entries(select(.value != null))')
set -C
printf '%s\n' "$payload" > "$1"
```

Replace `shop` and `checkout` in both the identity and ID. Generate the file once per deployment attempt. The script refuses to overwrite an existing file. Set `HB_TIME_MS` to the actual deployment timestamp when available. Otherwise the script records the time it runs, so run it at completion. To report `STARTED`, `FAILED` or `CANCELLED`, run a separate step for the actual outcome, with the corresponding `HB_STATUS` and a separate output file.

## GitHub Actions

Append these steps to the existing production deployment job under `steps`, after checkout and a successful rollout. Use a protected `prod` environment with an approved branch, a [GitHub Actions variable](https://docs.github.com/en/actions/reference/workflows-and-actions/variables) for the destination and an environment secret for the token. This example uses GitHub.com and [workflow artifacts](https://docs.github.com/en/actions/tutorials/store-and-share-data).

```yaml
- name: Record the completed deployment
  shell: bash
  run: |
    export HB_ENVIRONMENT=prod HB_STATUS=SUCCESS
    export HB_SOURCE="/github/$GITHUB_REPOSITORY"
    export HB_ATTEMPT="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
    export HB_VERSION="$GITHUB_SHA" HB_COMMIT_SHA="$GITHUB_SHA"
    export HB_REPOSITORY_URL="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY"
    export HB_PIPELINE_ID=github-checkout-prod
    export HB_RUN_URL="$HB_REPOSITORY_URL/actions/runs/$GITHUB_RUN_ID"
    bash ci/make-hertzbeat.sh "hertzbeat-$HB_ATTEMPT.json"
- name: Preserve the event
  uses: actions/upload-artifact@v4
  with:
    name: checkout-prod-${{ github.run_id }}-${{ github.run_attempt }}
    path: hertzbeat-${{ github.run_id }}-${{ github.run_attempt }}.json
    if-no-files-found: error
    retention-days: 7
- name: Send the event
  shell: bash
  env:
    HERTZBEAT_URL: ${{ vars.HERTZBEAT_URL }}
    HERTZBEAT_TOKEN: ${{ secrets.HERTZBEAT_TOKEN }}
  run: bash ci/send-hertzbeat.sh "hertzbeat-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.json"
```

For `acme/shop`, confirm the GitHub repository `https://github.com/acme/shop` and pipeline `github-checkout-prod` with base `https://github.com/acme/shop/actions/runs`. A workflow rerun keeps its run ID and increments the attempt. Only use the new attempt when the job really deploys again.

## GitLab CI

Merge this job into `.gitlab-ci.yml` or add the reporting commands to the existing deployment job. Replace `./ci/deploy-checkout.sh` with the command that deploys and waits for the rollout. Configure protected, environment-scoped variables for `prod` and mask the token. Use a runner with a trusted image.

```yaml
deploy-checkout-prod:
  stage: deploy
  environment:
    name: prod
  rules:
    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH && $CI_COMMIT_REF_PROTECTED == "true"'
  script:
    - ./ci/deploy-checkout.sh prod "$CI_COMMIT_SHA"
    - |
      export HB_ENVIRONMENT="$CI_ENVIRONMENT_NAME" HB_STATUS=SUCCESS
      export HB_SOURCE="/gitlab/$CI_PROJECT_ID"
      export HB_ATTEMPT="$CI_PIPELINE_ID-$CI_JOB_ID"
      export HB_VERSION="$CI_COMMIT_SHA" HB_COMMIT_SHA="$CI_COMMIT_SHA"
      export HB_REPOSITORY_URL="$CI_PROJECT_URL"
      export HB_PIPELINE_ID=gitlab-checkout-prod
      export HB_RUN_URL="$CI_PIPELINE_URL" HB_JOB_URL="$CI_JOB_URL"
      bash ci/make-hertzbeat.sh "hertzbeat-$CI_JOB_ID.json"
    - bash ci/send-hertzbeat.sh "hertzbeat-$CI_JOB_ID.json"
  artifacts:
    when: always
    paths:
      - hertzbeat-$CI_JOB_ID.json
    expire_in: 7 days
```

For a project at `https://gitlab.example.com/acme/shop`, confirm that GitLab repository and use `https://gitlab.example.com/acme/shop/-` for `gitlab-checkout-prod`. The [predefined web URLs](https://docs.gitlab.com/ci/variables/predefined_variables/) cover the pipeline and job. Never use `CI_REPOSITORY_URL`, which can contain credentials. A retried deployment job gets a new job ID. For delivery-only retries, retrieve the original [job artifact](https://docs.gitlab.com/ci/jobs/job_artifacts/).

## Jenkins

Add this stage to a Declarative Pipeline after the successful deployment, on an agent with the checkout and scripts. Configure `HERTZBEAT_URL` in trusted job configuration and store the token as a **Secret text** credential named `hb-checkout-prod`. This example assumes one rollout per build, a Git checkout exposing `GIT_COMMIT` and the standard [Jenkins build variables](https://www.jenkins.io/doc/book/pipeline/jenkinsfile/).

```groovy
stage('Report checkout deployment') {
  steps {
    sh '''
      export HB_ENVIRONMENT=prod HB_STATUS=SUCCESS
      export HB_SOURCE=/jenkins/main/checkout-prod
      export HB_ATTEMPT="$BUILD_NUMBER"
      export HB_VERSION="$GIT_COMMIT" HB_COMMIT_SHA="$GIT_COMMIT"
      export HB_REPOSITORY_URL=https://github.com/acme/shop
      export HB_PIPELINE_ID=jenkins-checkout-prod
      export HB_RUN_URL="$BUILD_URL"
      bash ci/make-hertzbeat.sh "hertzbeat-$BUILD_NUMBER.json"
    '''
    archiveArtifacts artifacts: "hertzbeat-${env.BUILD_NUMBER}.json"
    withCredentials([string(credentialsId: 'hb-checkout-prod', variable: 'HERTZBEAT_TOKEN')]) {
      sh 'bash ci/send-hertzbeat.sh "hertzbeat-$BUILD_NUMBER.json"'
    }
  }
}
```

Keep the controller and job in `HB_SOURCE` because build numbers are local to a job. The [credentials binding](https://www.jenkins.io/doc/pipeline/steps/credentials-binding/) is limited to the send step. Single-quoted Groovy passes the script to the shell without expanding the secret in Groovy. Confirm `jenkins-checkout-prod` with `https://jenkins.example.com/job/checkout-prod`. Configure Jenkins to generate a matching HTTPS `BUILD_URL`. If a multibranch job needs encoded path segments, omit the URL from the payload and adapt the helper's required fields.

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
    url: https://hb.example.com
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
              "deploymentUrl": "https://argocd.example.com/applications/argocd/checkout-prod"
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

The trigger checks the application, rollout result, synchronization, health and 40-character revision. Confirm `argocd-checkout-prod` with the exact application URL `https://argocd.example.com/applications/argocd/checkout-prod`. For another environment, give it its own trigger, template, subscription and credential.

The completion timestamp and revision come from the same operation. `oncePer` limits repeat notifications during health changes. A later sync of the same revision has a different finish time. If your controller can complete identical syncs within one timestamp unit, supply a unique operation ID from your deployment system.

## Verify and retry safely

1. Check the event's identity, version and timestamp and the HTTP response. A sender failure can follow a successful rollout. Check the deployment before rerunning any job that changes production.
2. Open **Releases & changes** in the target workspace. Verify the event and confirmed links, then check the version against runtime evidence. A missing link can mean that the base path or pipeline ID differs.
3. If delivery was interrupted, download the original JSON from a trusted artifact store, inject the same workspace's secret, and use only the sender below. Keep artifacts private, retain them for the retry period and never archive headers or environment dumps.

```bash
bash ci/send-hertzbeat.sh saved-event.json
```

For Argo CD, retry the same rendered CloudEvent with its original `id` and `time`. The sender accepts structured JSON as well. Do not rebuild a past event from a newer Application status. An acknowledged replay returns `duplicate: true`. HTTP 409 means an event already exists under that key with different data. Compare the saved bodies before deciding whether a new deployment occurred.

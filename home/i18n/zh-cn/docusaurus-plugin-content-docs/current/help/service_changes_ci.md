---
id: service_changes_ci
title: 从 CI/CD 上报服务发布（2.0 alpha）
sidebar_label: CI/CD 发布模板
keywords: [HertzBeat, GitHub Actions, GitLab CI, Jenkins, Argo CD, CI/CD]
---

一次部署选择一个上报入口。以下示例上报 `shop/checkout` 在生产环境成功完成的一次发布。先按[接入指南](./service_changes.md)准备工作区、验证事件并确认链接。使用 GitOps 时，建议由能观测实际部署结果的控制器上报。仅凭合并代码、构建成功或推送镜像，无法确认部署已完成。

## 启用模板前

- 在部署完成并通过检查后立即运行上报步骤。替换示例中的服务、仓库、流水线、集群和主机名。每个上报方使用一个**稳定的来源标识**。如果同一工作区接入多个 CI 实例，请把服务器标识也放进来源。
- 示例假定应用的 `service.version` 是部署代码的完整 Git SHA。若应用上报 `1.8.4`，则将 `HB_VERSION` 设为 `1.8.4`，`HB_COMMIT_SHA` 仍填实际源码提交。部署制品与当前检出的代码不一致时，从制品元数据读取版本和提交。
- 将 `HERTZBEAT_URL` 配置为可信的 HTTPS 站点，例如 `https://hb.example.com`。像保护密钥一样保护该地址，避免令牌被发往篡改后的目标。把短期 `api-admin` 令牌放入 `HERTZBEAT_TOKEN`，只允许受信任的执行器在受保护的环境使用。不要让未经审核的拉取请求代码接触凭据。关闭 shell 命令跟踪和详细 HTTP 日志。
- 接入预发布时，同时修改实际部署环境和事件环境，单独配置凭据、流水线 ID，并在 **管理关联** 中确认对应地址。环境值应与 `deployment.environment.name` 完全一致。避免多个系统重复上报同一次部署。

## GitHub Actions、GitLab CI 和 Jenkins 共用脚本

将[接入指南](./service_changes.md)中的发送脚本保存为 `ci/send-hertzbeat.sh`，将以下脚本保存为同一可信代码库中的 `ci/make-hertzbeat.sh`。执行器需要 Bash、curl 和 jq。每次部署使用干净的工作目录。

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

同步替换身份字段和事件 ID 中的 `shop`、`checkout`。每次部署尝试只生成一次文件，脚本拒绝覆盖已有文件。若能获得实际部署时间，请用 `HB_TIME_MS` 传入毫秒时间戳。否则脚本记录执行时刻，需在部署完成后立即运行。要上报 `STARTED`、`FAILED` 或 `CANCELLED`，请在对应状态实际发生时单独执行，修改 `HB_STATUS` 并使用独立文件名。

## GitHub Actions

将以下步骤追加到现有生产部署任务的 `steps` 中，放在检出代码、成功完成部署之后。使用受保护的 `prod` 环境，限制可部署的分支，用 [GitHub Actions 变量](https://docs.github.com/en/actions/reference/workflows-and-actions/variables)保存目标地址，用环境密钥保存令牌。示例使用 GitHub.com 的[工作流制品](https://docs.github.com/en/actions/tutorials/store-and-share-data)保存事件。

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

以 `acme/shop` 为例，确认 GitHub 仓库 `https://github.com/acme/shop`，将 `github-checkout-prod` 的可信基础 URL 设为 `https://github.com/acme/shop/actions/runs`。重新运行工作流时，运行 ID 保持不变，尝试次数递增。只有实际重新部署时才使用新尝试编号。

## GitLab CI

将以下任务合并到 `.gitlab-ci.yml`，或将上报命令加入现有部署任务。用实际执行部署并等待完成的命令替换 `./ci/deploy-checkout.sh`。为 `prod` 配置受保护且限定环境的变量，开启令牌掩码，使用可信的执行器镜像。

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

假设 GitLab 项目是 `https://gitlab.example.com/acme/shop`，请确认该仓库，并将 `gitlab-checkout-prod` 的基础 URL 设为 `https://gitlab.example.com/acme/shop/-`。用[预定义网页地址](https://docs.gitlab.com/ci/variables/predefined_variables/)分别指向流水线和任务。不要使用可能内嵌凭据的 `CI_REPOSITORY_URL`。重新运行部署任务会产生新的任务 ID。若只需要重发通知，请取回原来的[任务制品](https://docs.gitlab.com/ci/jobs/job_artifacts/)。

## Jenkins

在声明式流水线中，将以下阶段加到成功部署之后，确保执行节点上已有检出的代码和脚本。在可信任务配置中设置 `HERTZBEAT_URL`，将令牌存为名为 `hb-checkout-prod` 的 **Secret text** 凭据。示例假设每次构建部署一次，Git 检出后可读取 `GIT_COMMIT`，且可使用标准 [Jenkins 构建变量](https://www.jenkins.io/doc/book/pipeline/jenkinsfile/)。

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

构建号只在单个任务内有效，`HB_SOURCE` 应标明控制器和任务。[凭据绑定](https://www.jenkins.io/doc/pipeline/steps/credentials-binding/)只包裹发送步骤。Groovy 使用单引号，把变量交给 shell 处理，避免 Groovy 展开密钥。将 `jenkins-checkout-prod` 的基础 URL 设为 `https://jenkins.example.com/job/checkout-prod`，确保 Jenkins 生成的 HTTPS `BUILD_URL` 与之匹配。若多分支任务必须使用编码路径，请从事件中省略该地址，并相应调整共用脚本的必填检查。

## Argo CD Notifications

此示例为 `argocd` 命名空间中的单一 Git 源 Application 配置 [Webhook 服务](https://argo-cd.readthedocs.io/en/stable/operator-manual/notifications/services/webhook/)和[通知触发器](https://argo-cd.readthedocs.io/en/stable/operator-manual/notifications/triggers/)，直接发送结构化 CloudEvent，无需前面的 shell 脚本。

**先核对版本。** 仅当同步的 Git 修订号就是应用实际部署的版本时，才可直接使用此模板。独立 GitOps 仓库的修订号通常对应部署清单。这种情况下，请从发布元数据获得对应的应用版本，或改由实际部署任务上报。示例特意省略了应用仓库和源码提交字段。

1. 通过密钥管理系统，在控制器命名空间的 `argocd-notifications-secret` 中提供 `hb-prod-token` 键。限制对密钥、控制器配置和 Application 的修改权限。不要将令牌写入 Git。
2. 将以下配置项合并到已有的 `argocd-notifications-cm` 中。替换两个 HTTPS 主机和控制器标识 `main`，明确指定 Application、服务和环境的对应关系。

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

将以下订阅合并到相应 Application 的元数据中，保留其他注解。

```yaml
metadata:
  name: checkout-prod
  namespace: argocd
  annotations:
    notifications.argoproj.io/subscribe.on-checkout-prod.hertzbeat: ""
```

触发器会检查应用、部署结果、同步状态、健康状态和 40 位修订号。将 `argocd-checkout-prod` 的可信基础 URL 设为该应用的准确地址 `https://argocd.example.com/applications/argocd/checkout-prod`。其他环境使用独立的触发器、模板、订阅和凭据。

完成时间和修订号都来自同一次同步操作。`oncePer` 可减少健康状态变化带来的重复通知。以后再次同步同一修订时，完成时间会变化。如果控制器能在一个时间戳精度单位内多次完成同一修订的同步，请使用部署系统提供的唯一操作 ID。

## 验证与安全重投

1. 检查事件的服务身份、版本、时间戳和 HTTP 响应。实际部署成功后，仍可能因上报失败而使任务失败。重新运行会修改生产环境的任务前，先核对部署结果。
2. 在目标工作区打开 **发布与变更**，检查记录和已确认链接，再与运行时观测版本核对。链接缺失时检查基础路径和流水线 ID。
3. 若发送中断，从可信制品库取回最初生成的 JSON，注入同一工作区的密钥，只执行以下发送脚本。限制制品访问权限，保留到重试期限结束。不要归档请求头或环境变量转储。

```bash
bash ci/send-hertzbeat.sh saved-event.json
```

对于 Argo CD，请使用最初渲染的 CloudEvent，保持 `id` 和 `time` 一致。发送脚本也支持结构化 JSON。不要按更新后的 Application 状态重建历史事件。原样重投会返回 `duplicate: true`。HTTP 409 表示相同标识下已有不同数据，请比较原始报文，再判断是否发生过新的部署。

---
id: service_changes_ci
title: 从 CI/CD 上报服务发布（2.0 alpha）
sidebar_label: CI/CD 发布模板
keywords: [HertzBeat, GitHub Actions, GitLab CI, Jenkins, Argo CD, CI/CD]
---

每次部署只选择一个上报方，由掌握实际部署结果的任务或控制器负责。先按[接入指南](./service_changes.md)配置工作区、遥测和可信链接。构建或推送成功还不能证明哪个版本正在接收流量。

## 所有 CI/CD 平台共用一个脚本

从 HertzBeat 源码中取经过审核、固定版本的 `script/ci/hertzbeat-delivery.sh`，放到可信任务工作目录的相同路径。执行器需要 Bash 4 及以上版本、jq 1.6 及以上版本、curl 7.58 及以上版本，以及 `sha256sum` 或 `shasum`。每次部署使用全新且支持硬链接的私有工作目录，脚本写入成功后才会生成目标文件。禁止让未经审核的代码接触部署凭据。

构建时按不可变的制品摘要记录应用仓库、版本和完整提交。部署后核对实际摘要，从对应的发布元数据导出示例所用的 `DEPLOYED_VERSION`、`DEPLOYED_COMMIT_SHA` 和 `DEPLOYED_ARTIFACT`。将 `DEPLOYMENT_ID` 设为部署系统本次尝试的唯一标识，替换示例中的服务、仓库和上报方信息。

### 无需令牌即可生成事件

部署通过检查后立即执行。`prepare` 只生成一份私有的原生 JSON 文件，拒绝覆盖已有文件，全程不访问网络。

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

| 输入变量 | 取值 |
| --- | --- |
| `HB_SERVICE_NAME`、`HB_SERVICE_NAMESPACE`、`HB_ENVIRONMENT` | 分别与 `service.name`、`service.namespace` 和 `deployment.environment.name` 完全一致。应用未设置命名空间或环境时，用 `unset` 取消对应的变量。缺失的维度只匹配同样缺失该维度的部署。 |
| `HB_VERSION`、`HB_REPOSITORY_URL`、`HB_COMMIT_SHA` | 实际部署应用的 `service.version`、HTTPS 仓库根地址和 40 或 64 位十六进制提交。脚本要求完整 SHA，便于回查代码。 |
| `HB_SOURCE`、`HB_PIPELINE_ID` | 包含 CI 实例和项目或任务的稳定来源路径，以及在 **管理关联** 中确认的固定流水线 ID。 |
| `HB_ATTEMPT`、`HB_STATUS` | 每次实际部署使用唯一尝试编号。按实际阶段填写 `STARTED`、`SUCCESS`、`FAILED` 或 `CANCELLED`，每个阶段分别保存文件。 |

可选变量包括 `HB_TIME_MS`（事件发生时的 Unix 毫秒时间戳，默认当前时间）、`HB_ARTIFACT`（不带 URL 协议的不可变制品标识）、`HB_ROLLBACK`（`true` 或 `false`，默认 `false`）以及 `HB_PULL_REQUEST`（正整数 PR 编号或项目内 MR 编号）。

要在 **回滚核对** 中匹配摘要，基准和回滚事件的 `HB_ARTIFACT` 都只填 `sha256:` 加 64 位小写十六进制字符。请在发布元数据中另存完整镜像引用。标签或镜像地址无法通过摘要核对。

只在符合[接入指南](./service_changes.md)的 HTTPS 地址规则时设置 `HB_RUN_URL`、`HB_JOB_URL`、`HB_DEPLOYMENT_URL`。省略含凭据、查询参数、片段、百分号编码或点路径段的链接。非法链接会阻止生成文件。代码平台与 CI 分开确认。每个流水线地址须等于对应 ID 的可信基础地址，或以该地址加 `/` 开头。

### 先归档，再发送

仅将 JSON 存入私有制品库。在受保护的发送步骤注入短期 `api-admin` 令牌 `HERTZBEAT_TOKEN`，将 `HERTZBEAT_URL` 固定为可信源站，例如 `https://hb.example.org`。仅使用 ASCII DNS 主机名或规范的 IPv4 地址，可带端口，不带路径、用户信息、查询参数或片段。令牌具有广泛的管理员权限，请保护这两项配置，禁止分支输入覆盖，并为不同环境使用独立凭据。

```bash
bash script/ci/hertzbeat-delivery.sh send delivery.json
```

脚本验证 HTTPS 证书，固定向 `/api/delivery/events` 发送请求，忽略 curl 配置和代理，拒绝重定向。脚本校验 HTTP 200、响应码 0、事件 ID 完全一致及布尔型 `duplicate`，只输出确认结果。请关闭 shell 命令跟踪和详细 HTTP 日志。

## Jenkins 部署 GitLab 项目

将此阶段加在可信声明式流水线的成功部署步骤后，在同一执行节点提供三个 `DEPLOYED_*` 变量。将令牌保存为名为 `hb-checkout-prod` 的 Jenkins **Secret text** 凭据，使用[凭据绑定](https://www.jenkins.io/doc/pipeline/steps/credentials-binding/)限定在发送步骤。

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

确认 GitLab 仓库 `https://gitlab.example.org/acme/shop`，将 `jenkins-checkout-prod` 的基础地址设为 `https://jenkins.example.org/job/checkout-prod`。[构建号](https://www.jenkins.io/doc/book/pipeline/jenkinsfile/#using-environment-variables)只在任务内唯一，请让来源区分控制器和任务。一次构建多次部署时，将实际部署编号加入尝试编号及文件名。多分支任务路径含百分号编码时省略 `HB_RUN_URL`。只有确认 `GIT_COMMIT` 对应实际部署的应用制品时才可使用它。

## GitLab CI

在受保护的 `deploy-checkout-prod` 任务将当前应用项目部署到 `prod` 后，把这段命令追加到该任务的 `script`。从已部署制品取得三个 `DEPLOYED_*` 变量。使用[项目网页地址](https://docs.gitlab.com/ci/variables/predefined_variables/)，切勿复制可能内嵌任务令牌的 `CI_REPOSITORY_URL`。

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

将事件文件加入该任务的[制品](https://docs.gitlab.com/ci/jobs/job_artifacts/)。

```yaml
artifacts:
  paths: [delivery.json]
  expire_in: 7 days
```

在 `.gitlab-ci.yml` 中增加独立发送任务。确保规则与部署任务一致。将两个发送变量设为受保护且仅供 `prod-reporter` 使用，对令牌开启掩码。发送失败时可用原制品单独重试该任务。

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

对于示例项目，将 `gitlab-checkout-prod` 的基础地址设为 `https://gitlab.example.org/acme/shop/-`，同时覆盖流水线和任务路径。仅在已确认部署提交对应的项目内 MR IID 时设置 `HB_PULL_REQUEST`。

## GitHub Actions

将以下步骤追加到 GitHub.com 受保护的部署任务。通过任务环境提供 `DEPLOYED_*`。使用受保护的[变量](https://docs.github.com/en/actions/reference/workflows-and-actions/variables)保存目标地址，使用环境密钥保存令牌。仅允许可信人员读取[工作流制品](https://docs.github.com/en/actions/tutorials/store-and-share-data)。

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

为 `github-checkout-prod` 确认 `$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs` 展开后的实际地址。重跑工作流会增加尝试次数。只有再次发生实际部署时才生成新事件。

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

将以下订阅合并到相应 Application 的元数据中，保留其他注解。

```yaml
metadata:
  name: checkout-prod
  namespace: argocd
  annotations:
    notifications.argoproj.io/subscribe.on-checkout-prod.hertzbeat: ""
```

触发器会检查应用、部署结果、同步状态、健康状态和 40 位修订号。将 `argocd-checkout-prod` 的可信基础 URL 设为该应用的准确地址 `https://argocd.example.org/applications/argocd/checkout-prod`。其他环境使用独立的触发器、模板、订阅和凭据。

完成时间和修订号都来自同一次同步操作。`oncePer` 可减少健康状态变化带来的重复通知。以后再次同步同一修订时，完成时间会变化。如果控制器能在一个时间戳精度单位内多次完成同一修订的同步，请使用部署系统提供的唯一操作 ID。

## 重投原始事件

遇到暂时性错误，curl 最多重试三次，每次使用相同内容。若仍未成功，请单独确认部署实际状态。取回最初归档的私有制品，使用同一工作区的发送配置，**仅重跑以下命令**。

```bash
bash script/ci/hertzbeat-delivery.sh send delivery.json
```

HertzBeat 按工作区、来源和事件 ID 去重。脚本对命名空间、服务、环境、流水线 ID、部署尝试和状态组成的 JSON 数组取摘要。原样重投返回 `duplicate=true`。同一键下改动任何内容，包括时间戳，都会返回 HTTP 409。请先核对原始文件与已存事件。

对于[结构化 CloudEvents 1.0 和 CDEvents](./service_changes.md)，保留渲染后的完整 JSON、原始 ID 和时间戳。`send` 使用 `id` 或 `context.id` 核对收据。CDEvents `service.deployed` 只表示成功。若制品 ID 与运行版本不同，请提供 `customData.version`。不要用后续的 Application 状态重建 Argo CD 历史事件。

```bash
bash script/ci/hertzbeat-delivery.sh send rendered-event.json
```

## 上报回滚到原制品的结果

通过既有 CD 流程按摘要恢复之前验证过的制品。部署检查通过后，从恢复的制品读取三个 `RESTORED_*` 值。用新任务、新的 `ROLLBACK_DEPLOYMENT_ID` 和实际来源，避免沿用旧链接或时间戳。以下示例延续前面的通用部署流程。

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

归档 `rollback.json` 后，在受保护的步骤发送。

```bash
bash script/ci/hertzbeat-delivery.sh send rollback.json
```

回滚失败时按真实结果上报。若通过 revert 提交重新构建，请上报新提交和制品。在[发布与变更](./service_changes.md)的 **回滚核对** 中对照回滚前后的服务错误请求数和总请求数，分别检查运行 SHA 与原告警的恢复时间。摘要匹配仅说明上报值一致。

---
id: service_changes
title: 服务发布与变更（2.0 alpha）
sidebar_label: 发布与变更
keywords: [HertzBeat, 服务发布, 变更, CI/CD, OpenTelemetry, CloudEvents, CDEvents]
---

在 **服务** 详情中打开 **发布与变更**，可以查看告警前最后一次成功发布、窗口内实际观测到的版本，以及对应的提交和流水线。建议先在测试工作区上报一条事件，确认记录和链接正确，再接入 [CI/CD 模板](./service_changes_ci.md)。

## 准备工作区和凭据

用管理员账号登录目标工作区，在 **设置 → API Token**（`/settings/tokens`）生成设置了过期时间的令牌。将令牌保存到密钥管理系统，只向需要它的步骤注入对应凭据。

| 用途 | API Token 访问范围 | 使用位置 |
| --- | --- | --- |
| 上报发布事件或修改已确认的关联 | 管理 API（`api-admin`） | 受保护的部署任务或管理员客户端 |
| 查询变更和关联设置 | 只读查询（`readonly-query`） | 有管理员权限的排障客户端 |
| 发送 OTLP 数据 | OTLP 数据接入（`otlp-ingest`） | 遥测导出器 |

默认配置要求管理员角色才能访问发布和关联接口。**`api-admin` 拥有广泛的管理权限**，首版没有仅限发布上报的令牌。限制能修改部署任务和目标地址的人员，定期轮换令牌，停用时及时撤销。不要把管理令牌放进 URL、事件正文、日志或应用容器。使用可信的 HTTPS 地址并校验证书。

工作区由认证凭据决定。CI、遥测和排障使用的凭据应属于同一工作区，查询参数和事件中不要传工作区标识或令牌。`environment` 用于在工作区内区分环境。生产和预发布应分开管理凭据，需要隔离访问权限时使用独立的工作区。

## 对齐应用和发布事件的身份

示例将 `shop` 命名空间下的 `checkout` 服务以 `1.8.4` 版本发布到 `prod`。在**产生遥测的应用进程**上设置以下资源属性。如果使用[支持环境变量的 OpenTelemetry SDK](https://opentelemetry.io/docs/specs/otel/configuration/sdk-environment-variables/)，请在启动应用前合并已有属性。

```shell
export OTEL_SERVICE_NAME=checkout
export OTEL_RESOURCE_ATTRIBUTES='service.namespace=shop,deployment.environment.name=prod,service.version=1.8.4,vcs.repository.url.full=https://git.example.org/acme/shop,vcs.ref.head.revision=0123456789abcdef0123456789abcdef01234567'
```

| OTel 资源属性 | 发布事件字段 | 用途 |
| --- | --- | --- |
| `service.name` | `serviceName` | 应用实际上报的服务名 |
| `service.namespace` | `serviceNamespace` | 区分同名服务 |
| `deployment.environment.name` | `environment` | 区分 `prod`、`staging` 等部署环境 |
| `service.version` | `version` | 将发布版本与链路、日志或指标匹配 |
| `vcs.repository.url.full` | `repositoryUrl` | 部署代码对应的仓库 HTTPS 根地址 |
| `vcs.ref.head.revision` 或 `git.commit.sha` | `commitSha` | 与仓库地址位于同一资源的完整部署提交 SHA |

各字段的拼写和大小写必须一致。`v1.8.4` 与 `1.8.4` 是两个版本。精确查询时，省略命名空间或环境只会匹配同样缺失该维度的记录。应用和事件应一致地填写或省略它们。目录自动生成的 `otel-…` 名称可能与实际 `service.name` 不同。

没有遥测或尚未登记服务时，也可上报和精确查询发布事件。需要运行时证据时，配置 GreptimeDB 存储（`warehouse.store.greptime.enabled`），将 OTLP 信号发到同一工作区。链路、日志和指标的 HTTP 路径分别为 `/api/otlp/v1/traces`、`/api/otlp/v1/logs` 和 `/api/otlp/v1/metrics`。产生流量后到 **Explore** 核对资源属性。版本、仓库和 SHA 应随同一资源上报。若同时填写两个提交字段，请保持值一致。上报事件不会自动创建服务档案。

## 上报一条发布并验证重投

在测试工作区使用[通用 CI 脚本](./service_changes_ci.md)，每次部署使用新的私有工作目录。已登记服务可从 **管理关联 → 上报交付事件** 复制预填服务身份的示例。下文按 **2026 年 12 月 25 日 01:00 UTC** 回查。实际接入时请使用真实部署时间、版本和完整提交 SHA。应用未设置命名空间或环境时，用 `unset` 取消对应变量。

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

先归档文件，再在受保护的发送步骤中将 `HERTZBEAT_URL` 固定为可信 HTTPS 源站，由密钥管理系统注入 `HERTZBEAT_TOKEN`。连续两次向 `POST /api/delivery/events` 发送同一文件，验证重投。

```bash
bash script/ci/hertzbeat-delivery.sh send delivery.json
bash script/ci/hertzbeat-delivery.sh send delivery.json
```

脚本会核对收据中的事件 ID。首次写入输出 `duplicate=false`，原样重投输出 `duplicate=true`，只保留一条记录。同一工作区、`source` 和 `eventId` 下改动数据会返回 HTTP 409。**重投时复用原文件。** 实际回滚时请使用新的尝试编号，填写恢复的版本并设置 `HB_ROLLBACK=true`。

### 回查发布记录

在同一 HertzBeat 站点打开以下路径，查看示例对应的 00:30–01:30 UTC 时间窗。若使用“最近一小时”之类的相对时间，可能看不到这条历史记录。

```text
/observability/services?section=changes&observed=true&serviceName=checkout&serviceNamespace=shop&environment=prod&start=1798158600000&end=1798162200000&timeZone=UTC
```

也可以用 API 核对。将只读令牌注入 `HERTZBEAT_READ_TOKEN`，在 Bash 中执行以下命令。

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

检查 `state` 是否为 `ready`、`identity` 的三个维度是否匹配，以及 `events` 是否包含刚才的事件。查看实时发布时，在[服务目录](./service_observability.md)切到 **已登记服务** 并选择相应服务，打开 **发布与变更**，选择覆盖部署时刻的时间范围。告警、监控和服务拓扑中出现 **查看服务变更** 时，也可以从该入口进入。

## 关联代码仓库和流水线

1. 核对命名空间和环境。若看不到 **管理关联**，可通过 **更改档案关联 → 指定服务档案** 选择已有服务。手工指定的关系对该逻辑服务的所有环境生效。若新服务已有遥测，请打开 **服务概览 → 登记观测到的服务**，核对部署并确认登记，再回到 **发布与变更**。
2. 选中发布，打开 **管理关联**，核对实体和关联监控。选择 **审核仓库** 或 **添加仓库**，核实 HTTPS 根地址。按代码托管平台选择类型，与 CI 系统无关。示例中为 `https://git.example.org/acme/shop` 选择 GitHub。单仓多服务时，每行填写一个相对路径或 glob 模式，例如 `services/checkout/**`。留空表示整个仓库。
3. 选择 **审核流水线** 或 **添加流水线**，为 `github-checkout-prod` 确认尽量窄的基础地址 `https://git.example.org/acme/shop/actions/runs`。保存后回到所选发布核对链接。

所选发布或目录中的建议都需要人工确认。保存前请核实主机、项目和路径。关联对**该实体的所有部署**生效，移除关联后仍保留历史记录。

| Git 平台（`provider`） | 匹配已确认仓库后可打开的链接 |
| --- | --- |
| GitHub（`github`） | 仓库、提交、PR、文件行和 Git 差异。路径使用 `组织或用户/仓库`。 |
| GitLab（`gitlab`） | 仓库、提交、MR、文件行和 Git 差异。支持多级子组。 |
| Gitea（`gitea`） | 仓库、提交、PR 和文件行。请在本地比较两次提交。 |
| 其他 Git 平台（`git`） | 仅打开仓库主页。可复制完整 SHA 和文件位置自行查询。 |

- **源码链接**中的提交和文件行需要 40 或 64 位完整 SHA。文件行定位到部署提交。用 `pullRequest` 填写项目内的 PR 或 MR 编号。
- **流水线链接**要求 `pipelineId` 完全匹配。`runUrl`、`jobUrl` 和 `deploymentUrl` 分别按同一个基础地址校验，只信任该地址本身或以它加 `/` 开头的子路径。示例中的 `/actions/runs-other` 和其他主机均不受信任。
- **URL 格式**也适用于尚未确认的事件字段。使用最长 2,048 个字符的绝对 HTTPS 地址，不带凭据、查询串、片段、百分号编码、空路径段、`.` 或 `..`。流水线路径段可用英文字母、数字和 `._-~`。建议使用去掉末尾斜杠和 `.git` 的仓库地址。HertzBeat 在本地拼接链接，不会拉取源代码或验证远程提交是否存在。

### 通过 API 管理关联

先用 `GET /api/entities/{entityId}/code-locations` 读取当前设置。向同一路径发送 `PUT` 时，正文只包含 `locations` 和 `pipelines`。**两个数组都将全量替换**，请基于读取的设置合并修改，保留已有仓库的 ID，新增仓库时省略 `id`。以下示例适用于没有其他关联的实体。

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

每个实体最多关联 32 个不重复的仓库和 32 条 ID 唯一的流水线。每个仓库都要提供 `paths` 数组，最多 32 个相对路径模式，每项最多 512 个字符。`[]` 表示整个仓库。单独移除仓库可用 `DELETE /api/entities/{entityId}/code-locations/{locationId}`。移除流水线则从全量替换列表中删去相应项。

核对报错行时，服务的仓库路径必须覆盖堆栈中的仓库相对路径。填写目录或文件名，`*`、`?` 在一个路径段内匹配，`**` 匹配零个或多个完整目录。例如 `src/main/java/shipping/**` 覆盖 `src/main/java/shipping/Quote.java`。若不匹配，请核对映射后再从服务进入原生代码行和提交。

GET、PUT 和 DELETE 的响应均包含 `data.revision`，是代表当前已确认设置的 64 位小写十六进制字符串。页面在 PUT 和 DELETE 时将它加上双引号，作为 `If-Match` 请求头发送。独立调用 API 时可以省略该请求头，此时旧草稿可能覆盖他人的更新。不要把 `revision` 放入 PUT 正文。

要执行条件更新，请将 `ENTITY_ID` 设为核实过的实体 ID。在新的私有目录中，用 Bash 和上文的只读令牌保存完整 GET 响应，并生成待编辑的请求正文。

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

编辑并核对 `settings.json`，保留 `settings-before.json` 原样不动。使用管理令牌提交全量替换请求。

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

下一次编辑使用本次响应返回的版本。HTTP 412 表示关联已发生变化，请重新读取、核对并合并修改后再用新版本提交。没有双引号、提供多个值或使用 `*` 都会返回 HTTP 400。实体不存在、不属于当前工作区或仓库关联 ID 不存在时，可能返回 HTTP 404。

## 支持的事件格式

每个请求只发送一个 JSON 对象，最大 64 KiB。`application/json` 支持下列三种格式。使用 `application/cloudevents+json` 时必须发送结构化 CloudEvent。暂不支持批量事件、二进制模式的 `ce-*` 请求头和 `data_base64`。CI 平台自己的 Webhook 报文需要先转换。

### 原生 JSON

通用脚本生成原生 JSON。未使用的可选字段直接省略。未知的原生字段、重复键、空白字符串、首尾空白和控制字符都会被拒绝。

| 字段 | 要求 |
| --- | --- |
| `eventId`、`source` | 必填字符串，分别最多 192 和 256 个字符。来源使用稳定的路径，例如 `/github/acme/shop`。 |
| `time` | 必填正整数，Unix 时间戳，单位为**毫秒** |
| `serviceName`、`serviceNamespace`、`environment` | 每项最多 128 个字符，仅 `serviceName` 必填 |
| `version`、`artifact` | 版本必填，制品标识可选，每项最多 512 个字符。使用不带 URL 协议前缀的标识。 |
| `status`、`rollback` | 状态必填，可选 `STARTED`、`SUCCESS`、`FAILED`、`CANCELLED`。回滚标记为可选布尔值，默认 `false`。 |
| `repositoryUrl`、`commitSha`、`pullRequest` | 均可选，分别填写仓库 URL、7–40 位或恰好 64 位十六进制提交号（统一转为小写）、最长 20 位的十进制正整数**字符串** |
| `pipelineId` | 可选，最多 128 个字符，以英文字母或数字开头，其余字符限英文字母、数字和 `._:/@-`，不能包含 `..` 和 `//` |
| `runUrl`、`jobUrl`、`deploymentUrl` | 可选，均须符合上文的 HTTPS 地址规则 |

### 结构化 CloudEvents 1.0

`source` 使用 URI 引用，时间采用带时区的 RFC 3339 格式。外层提供 `id`、`source` 和 `time`，原生 `data` 对象中不要再传 `eventId`、`source` 和 `time`。`type` 以 `dev.cdevents.` 开头时会进入 CDEvents 解析流程。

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

首版仅接受下表中的事件类型与上下文版本组合。可以直接发送完整的 JSON 事件。

| `context.type` | 上下文版本字段 |
| --- | --- |
| `dev.cdevents.service.deployed.0.2.0` | `context.version` 为 `0.4.0` 或 `0.4.1` |
| `dev.cdevents.service.deployed.0.3.0` | `context.specversion` 为 `0.5.0` |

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

`subject.id` 原样作为服务名，`subject.content.environment.id` 作为环境。`subject.content.artifactId` 同时作为制品标识和默认版本。若应用版本与制品标识不同，请在 `customData.version` 中填写实际版本。`customData` 还支持 `serviceNamespace`、`rollback` 和原生 Git、流水线字段。此类事件状态固定为 `SUCCESS`。失败及其他状态用原生 JSON 或普通 CloudEvent 上报。不要在 `customData` 中覆盖事件标识、服务名、环境、制品或状态。

若使用结构化 CloudEvent 包装，把整个 CDEvent 放入 `data`。外层 `id`、`source`、`type`、`time` 必须分别与上下文中的 `id`、`source`、`type`、`timestamp` 一致，外层 `subject` 必须等于 `subject.id`。

## 从告警定位到提交

在 **告警中心** 点击告警名称旁的 **调查**。聚合了多条告警时，按实例、时间和编号选择具体记录。展开列表行可查看关联资源或 **监控现状**。调查范围默认从这条告警触发前 1 小时到触发后 15 分钟。打开分享链接时沿用链接里的时间范围。缺少有效时间的记录仍可展开查看详情。

1. 先看顶部的当前状态。告警中的持续时长从触发算到最近一次确认状态的时间。关联监控的 **最近采集** 取自最近 15 分钟，指标集可能与触发时不同。单次采集成功不代表告警已恢复。更新失败时，页面会标明上次确认的状态和时间，可点击刷新重试。刷新时，日志、链路、采集记录和变更仍使用选定的调查时间范围。
2. 查看最接近触发时间的错误样本。**打开错误日志** 会定位到该条记录。样本中的 Trace ID 和服务能唯一匹配时，可 **打开对应链路**，有 Span ID 时可定位到对应 Span。仅凭时间接近，无法判断这条服务错误是否来自监控请求。
3. 查看 **发布与变更**。页面选择截至触发时最近的一次成功发布，时间并列时留给你选择。将该版本与错误日志中的运行版本对照。时间线展示服务各版本的整体趋势，并标出发布和告警时刻。**其他请求** 指同一服务、同一对比时段内的其余请求。若日志没有对应的该版本链路，版本摘要还可能提供 **打开失败链路** 入口。
4. 当日志佐证了运行提交，且错误样本或错误率升高指向该版本时，点击 **排查可疑提交**。页面在发布历史之前展示该版本的错误问题。分别核对堆栈文件行、最后修改该行的提交和部署提交。流水线链接可打开原平台上的构建记录。没有排查入口时，点击 **查看服务变更**，选择发布并查看关联数据。
5. 切换标签查看其他样本。页面按日志时间和链路开始时间分别保留最接近触发时刻的 100 条日志和 50 条链路，对应链路可能未入选。点击任意日志行或按 Enter 打开记录，点击 **返回告警调查** 可回到原告警和时间窗。

告警解除且时间戳顺序有效时，错误快捷入口和版本对比仅使用恢复前的记录。跨越恢复时刻的请求总数可能省略。服务趋势包含恢复后的时段时，调查页不显示这张图。点击 **查看服务变更**，可查看完整时间窗内的时间线、日志和回滚核对。手动选择其他发布可查看完整时段的对比，点击 **返回告警时的发布** 可恢复原选择。

所选日志或 Span 会显示自身资源属性中的运行版本、仓库和提交号。只有仓库已确认，且在同一类信号中观测到匹配的版本和提交时，才会显示提交链接。仅在链路中出现的提交号无法佐证日志。

HertzBeat 按日志时间或 Span 开始时间，查找当时最近一次成功发布，包括回滚和同一提交的重复发布。服务、命名空间、环境、版本、仓库、完整 SHA 都匹配，且流水线与运行地址已确认时，才会显示流水线链接。发布记录不完整、多次发布同时成功或样本时间恰好在切换所在毫秒时，链接会隐藏。若多个构建以相同版本和提交同时运行，仍需核实实际处理请求的实例。

即使请求很少，无法比较两个版本的错误率，仍可从 **窗口内该提交的错误请求 / 总请求** 打开失败链路。该计数覆盖整个窗口内同版本、同仓库和同提交的请求。样本还必须出现在所选发布生效后、下次成功发布前。版本号复用导致提交不唯一时，仍可打开已确认的流水线核对构建。

## 调整调查时间范围

点击 **调查时间范围**，选择从触发前多久开始查看。快捷选项的结束时间均为触发后 15 分钟。也可以按界面上的时区输入起止时间，点击 **应用**。告警中可点击 **截至现在**，将结束时间设为点击时刻。所选范围须包含触发时刻，最长 24 小时。浏览器后退可还原上次选择。

在图表中拖选时间段即可放大。高亮范围会包含告警触发点。松开鼠标前按 Esc 可以取消，放大后点击 **重置范围** 可以还原时间段。当前选择的指标保持不变。点击 **变更时间线** 可收起图表，保留变更次数入口。

例如，20:36 发布、21:06 触发告警。如果范围从 20:51 开始，图中看不到这次发布。图下仍可能显示窗口前最近一次成功发布。点击 **纳入时间线** 可向前扩展，最多再包含发布前 15 分钟的数据。如果发布与告警相隔太久，可点击 **查看发布时段** 在服务页核对。发布与告警的时间接近，不能单独证明故障原因。

点击变更次数或图上的标记，在侧栏核对发布。次数只统计所选范围内的记录，窗口前的发布在列表中单独标明。选择其他记录，可以核对对应的版本、发布提交、已验证的流水线和可用的 Git 差异。点击 **查看此发布** 进入服务页，或按 Esc 返回告警。

## 如何读懂时间线

- 页面默认选中告警时刻或之前最近的一次成功发布。没有告警时，以窗口结束时间为准。如果该毫秒内有多条成功记录，即使版本号相同，也需要手动选择一条。点击其他标记或记录可查看失败和回滚。`previous` 是窗口开始前最后一条通过交付接口上报的成功记录。如果该时刻有多条成功记录，接口不指定其中任何一条。请扩大时间窗查看这些事件。
- 展开 **观测到的版本** 中的条目，查看各 `service.version` 来自哪些信号。接口将 `traces`、`logs`、`metrics` 合并到 `versions[].signals`，`firstSeen` 和 `lastSeen` 是窗口内首次、末次观测时间。`revisions` 列出观测到的仓库与 SHA 组合，每组也有自己的 `signals`。滚动发布期间可能同时观测到多个版本。
- 只有同一条资源中的仓库地址和提交号才会配对。如果发布事件与遥测的同一版本 SHA 冲突，页面会保留候选提交，并停用自动 Git 对比。请先核对实际制品和源码提交，再判断发布是否与故障有关。
- `trend` 汇总所选服务部署各版本的 SERVER Span。仅有样本的时间桶才返回数据，包括桶起点 `time`（毫秒）、`requests`、`errors` 和可选的 `latencyP95Ms`。从 `start` 起按 `max(1, ceil((end - start) / 24))` 毫秒分桶，包含结束时刻，因此最多可能出现第 25 个点。缺失的桶保留空档，不做插值，缺失的延迟也不补零。
- GreptimeDB 中的 OTLP 日志若以支持的两种 CDEvents 类型之一作为事件名，会单独出现在 `deployments` 中。它们使用相同的资源身份，可携带资源属性 `service.version` 和日志属性 `log.record.uid`。同一次部署同时通过日志和交付接口上报时，可能出现两个标记。仅有这些部署标记不会被计为运行时版本观测。
- 页面时间窗最长 24 小时，变更 API 最长 30 天，包含起止时刻。窗口内通过交付接口上报的事件最多返回最新 100 条。候选身份或其他证据达到上限也可能使 `truncated` 为真。请缩短窗口或精确指定部署。

### 比较两次发布

先看 **发布前后对比**。选中成功发布后，若能确定相邻的上次成功发布，页面按两个发布时段分别统计入站请求。失败或取消的发布不会中断统计。下次成功发布会结束本段，即使两次的版本号相同。切换所在毫秒不计入任一段。

选择 **比较版本**，指定 **基准版本** 和 **对比版本**，查看版本汇总、端点变化和已观测错误类型。同一时间窗内需要至少两个不同版本的链路数据才能比较，参与对比的版本名最多 128 个字符。只有日志或指标的版本仍会列在 **观测到的版本** 中。请求总量和延迟需要 SERVER Span 数据。

如果两个版本都有链路数据，页面优先使用上一次不同版本的成功发布作为基准。否则请先核对两个版本选择框，再解读差异。仓库已确认且提交唯一时，可分别查看两端的提交。

**查看 Git 差异** 适用于 GitHub 和 GitLab。结果需完整，两个版本在同一已确认仓库中各自对应唯一且不同的完整 SHA。方向为基准 → 对比（`基准提交..对比提交`）。检查回滚时从故障版本指向恢复版本。任意平台都可在本地按此前后顺序代入完整 SHA，运行 `git diff BEFORE_SHA AFTER_SHA`。

若 `signals` 中没有指标，请检查时序是否保留 `service_version` 和匹配的服务名、命名空间、环境标签。需要提交证据时，同一个样本还应保留 `vcs_repository_url_full` 和 `vcs_ref_head_revision` 或 `git_commit_sha`。

### 核对回滚

在 **发布与变更** 中选中成功回滚或紧邻它的前一次成功发布。**回滚核对** 需要同一服务身份下连续、无歧义的成功交付记录，且窗口结果未截断。恢复版本的事件须上报 `rollback: true`。

- 对照 **基准发布**（若能确定，再往前一次成功发布）、**回滚前** 和 **回滚后** 各段的 **服务错误请求数 / 总请求数**。各段限于所选窗口，从本次发布后 1 毫秒到下次成功发布前 1 毫秒，或截至窗口末尾。切换所在毫秒不计入任一段。
- `requestGroups` 按去重后的 SERVER Span 统计，按版本、仓库和完整 SHA 区分目标发布、上次发布、其他提交和无法归属的请求。CLIENT 和 INTERNAL Span 可证明版本出现过，但不计入入站请求。优先检查有错误的分组，点击 **打开失败链路** 查看原始 Span。若故障提交仍在接收请求，先核实流量切换和实例版本。
- 每组包含 `requests`、`errors` 和可选的失败样本 `sample`（`traceId`、`spanId`、毫秒时间 `sampleTime`）。最多返回 100 组。只有实际观测到请求、全部与回滚目标一致、没有错误，且分组与 `trend` 总数一致、证据完整时，才会显示本段未见错误。无请求、混跑、窗口过短或结果截断时请核对采样和时间范围。
- **回滚制品摘要与基准一致** 仅表示两条事件上报的版本、仓库、提交和摘要一致。摘要格式为 `sha256:` 加 64 位小写十六进制字符。请到 CD 系统核实实际制品，并在 **告警调查** 单独查看 **恢复时间**。**触发至恢复** 按告警触发时间和记录的恢复时间计算，与回滚时刻相互独立。

## 按版本排查错误

选择有日志记录的成功发布，点击 **排查可疑提交**。只有一个匹配的问题时，页面会直接打开详情。有多个问题时，请对照失败请求的错误信息和堆栈选择。

从告警直接进入问题详情后，点 **查看错误样本** 可核对原始日志。点 **返回服务** 会回到这条问题的详情。要继续核对回滚，按 **Esc** 或点 **关闭**。此后再打开失败链路并返回，页面会保留选中的发布，已关闭的详情不会再次弹出。

也可打开 **关联证据 → 日志 → 错误问题**，核对 **发布版本** 筛选值。面板按日志资源的 `service.version` 筛选错误记录。没有选中版本或版本超过面板的 256 字符上限时，先检查实际筛选条件。其他服务异常信息仍可能覆盖整个时间窗。

问题详情里的 **可疑提交** 依据该问题首次留存的错误，时间可能早于当前选择。要定位源码行，管理员还需在 HertzBeat 服务器上单独提供 Git 和原应用项目可信、完整的本地仓库。确认网页链接不会克隆、更新或授权访问本地仓库。

点击 **查看错误样本** 核对原始错误。在部署 SHA 上打开堆栈指向的文件行，候选 SHA 指向最后修改这行的提交。**查看 Git 差异** 对比上一不同版本的成功发布与所选版本。请看清两端版本，候选提交可能早于两者。

源码链接要求仓库已确认，且所选发布对应唯一、有日志佐证的提交。首次留存错误位于当前窗口时，筛选后的首条错误必须与源码核对使用的首次留存样本精确到同一纳秒。版本、仓库、路径或提交不匹配时，请单独回查原始样本。

若首次错误早于当前窗口，只有服务端确认它属于窗口前最后一次成功发布，且来源、事件 ID、版本、仓库和完整 SHA 都一致，才会保留源码行和提交链接。错误还须晚于切换所在毫秒。窗口内首条匹配的错误也必须属于同一次发布。若期间有其他发布成功，即使重复发布同一提交，链接也会隐藏。

点击 **从发布时间核对** 可把起点扩展到本次发布，读取上一版基准。展开后的窗口不能超过 24 小时，结束时间、告警时刻和时区保持不变。浏览器后退可还原原来的短窗口。

使用 HertzBeat 服务账号运行 `git --no-lazy-fetch --version`，检查该账号使用的 Git 是否支持仅查询本地历史。

将下列映射合并到服务端配置中。将 `default` 替换为认证工作区 ID。这里的 `source` 指日志来源类型，通常是 `external`，与 CI 事件的 `source` 分开配置。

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

- 同一工作区、日志来源、命名空间、服务和环境可以关联多个仓库。为每个仓库配置不同的 `repository-url`，并在原始错误日志的资源中上报 `vcs.repository.url.full`。按规范化后的地址唯一匹配。缺少地址、多个映射命中或地址冲突时不会猜测。仅有一条不含 `repository-url` 的映射时，可以在本地查找候选行，无法核对跨发布差异。
- 配置 `environment` 时须精确匹配。省略它可跨环境查找候选行，注意避免与指定环境的映射重叠。比较两次部署时，缺失的环境只匹配同样缺失的环境。
- 用绝对路径指向只读、完整的本地仓库，单独维护历史。部署提交必须能从 `HEAD` 追溯到。要比较两次部署，请将 `repository-url` 设为该仓库受信任的 HTTPS 根地址。
- 对 Python 或未压缩的 JavaScript，示例会把堆栈里的 `/app/pay.py` 映射到仓库中的 `services/checkout/pay.py`。对于 Java，将 `source-directory` 设为包根目录，例如 `services/checkout/src/main/java`。
- 保留唯一的 `log.record.uid`、`service.version`、完整小写部署 SHA 和带文件行号的堆栈（如 `exception.stacktrace`）。须能按记录的纳秒时间唯一回查原始日志。候选提交取该错误发生前 90 天内最近修改堆栈行且符合条件的提交。

### 对照前一次部署核实报错行

对于 `external` 日志，HertzBeat 在同一工作区、服务、命名空间和环境中，取截至首条错误所在毫秒最近两次成功交付。两次均不能是回滚，各自所在毫秒也不能有其他成功记录。最近一次的版本和 SHA 须与日志一致。两条事件、`repository-url` 和日志中的 `vcs.repository.url.full` 经规范化后须指向同一仓库。

使用完整 SHA。基准提交须为部署提交的严格祖先，部署历史须包含候选提交，且两端同一路径都须是普通文件。所选发布须为首条错误发生时最近的成功记录。页面会核对两条事件各自的来源、ID 和提交。点击 **复制 git diff 命令**，在本地执行 `git diff BASELINE_SHA DEPLOYED_SHA`，从基准提交对比到部署提交。

| 结果 | 含义 |
| --- | --- |
| `existing` | 基准历史已包含候选提交，无法由此判断该行在基准版本中是否仍保留。 |
| `changed` | 基准历史未包含候选提交，部署版本的报错行落在两端差异内。 |
| `unchanged` | 基准历史未包含候选提交，但部署版本的报错行未落在两端差异内。 |

有候选提交也可能没有比较结果。证据不足时保留疑问，先用出错的输入复现，再判断原因。

展开本次发布的提交清单，核对报错行最后修改者与部署提交。`comparison.range.commits` 按 Git 拓扑顺序从新到旧列出基准到部署之间最多 20 个非合并提交，超出时 `truncated` 为 `true`。只列出完整 SHA，点击受信链接可到代码托管平台查看。列表缺失时，仍可检查已核实的行和差异。源码目录内的附近提交不能替代本次发布清单。

### 复现免运费报价失败

1. 在隔离环境中调用 `Quote.calculate("ZONE2", 500)` 和 `Quote.calculate("LOCAL", 500)`，查询 500 克运费。基准版本分别返回 455 分和 0 分。一个补丁新增优惠百分比计算 `(listCents - payableCents) * 100 / listCents`，普通用例仍通过。发布 SHA 对应之后一次无关的提交。
2. 在候选提交和发布版本上重放这两组请求。只有 `LOCAL` 因原价为零在 `Quote.java:10` 抛出 `ArithmeticException`。基于发布版本做隔离测试，只撤销百分比补丁，保留后续改动，两组请求均成功。
3. 通过 CD 按摘要回滚到固定的基准制品。重放两组请求，核对上报摘要、运行 SHA、分段请求数和原告警恢复时间。

## 排障

| 现象 | 检查项 |
| --- | --- |
| HTTP 400、413 或 415 | 核对字段类型、事件结构、请求大小和 Content-Type。移除查询参数和二进制模式请求头。使用平台提供的干净 HTTPS 网页地址。 |
| HTTP 401 或 403 | 检查 Bearer 令牌、过期时间、角色、访问范围和工作区。OTLP 接入令牌不能写发布事件。 |
| 上报返回 HTTP 409 或 503 | 409 时将待发送文件与首次发送的文件比较。503 时先恢复存储，再原样重投。 |
| 查不到记录或环境不对 | 检查工作区、毫秒单位、时区和各项身份字段。用上面的 GET 精确回查。告警信息不全时，可用 `serviceName` 和 `resolve=true` 查找候选，再去掉 `resolve` 按选定身份查询。 |
| `ambiguous` 或 `unbound` | 暂未选中发布。选择对应部署，或排查重复登记、手工关联和监控绑定。已登记服务用 `entityId`，只附加已核实的 OTel 字段。按监控查时单独使用 `monitorId`，确保只有一个有效服务绑定，且标签与注解一致。 |
| 运行时观测暂不可用 | `telemetry: unavailable` 时仍可能有交付历史或部分观测。检查 GreptimeDB 和导出器。查询成功但没有观测版本时，检查流量、采样和资源属性。 |
| 链接或版本差异不可用 | 核对实体、已确认平台、流水线 ID、路径和完整 SHA。GitHub 和 GitLab 支持直接打开版本差异。Gitea 或其他 Git 平台请在本地比较。 |

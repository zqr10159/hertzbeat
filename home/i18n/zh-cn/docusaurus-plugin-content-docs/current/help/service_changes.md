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
export OTEL_RESOURCE_ATTRIBUTES='service.namespace=shop,deployment.environment.name=prod,service.version=1.8.4,vcs.repository.url.full=https://github.com/acme/shop,vcs.ref.head.revision=0123456789abcdef0123456789abcdef01234567'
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

将以下内容保存为 `event.json`。示例时间固定为 **2026 年 12 月 25 日 01:00 UTC**，URL 和编号均为示例值。请在测试工作区验证，接入真实流水线时改用实际部署时间、提交和版本。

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

将下方脚本保存为 `ci/send-hertzbeat.sh`，运行环境需要 Bash、curl 和 jq。脚本从 `HERTZBEAT_TOKEN` 读取 Bearer 令牌，通过 `POST /api/delivery/events` 发送一个文件。基础地址来自可信配置，接口不接受查询参数。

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

由密钥管理系统注入 `HERTZBEAT_TOKEN`，替换示例主机后连续发送两次相同文件。

```bash
export HERTZBEAT_URL=https://hb.example.com
bash ci/send-hertzbeat.sh event.json
bash ci/send-hertzbeat.sh event.json
```

两次请求都应返回 HTTP 200。脚本输出响应中的 `data` 对象。首次写入时，`eventId` 与文件一致，`duplicate` 为 `false`。原样重投返回 `duplicate: true`，只保留一条记录。

**重试时复用首次发送的文件。** 工作区、`source` 和 `eventId` 共同标识一条事件。同一标识下的规范化数据发生变化，即使只修改 `time` 或 `status`，也会返回 HTTP 409。不同服务、环境、部署尝试和状态变化要用不同 ID。回滚时使用新 ID，填写恢复到的版本，并设置 `rollback: true`。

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
2. 打开 **管理关联**，核对实体 ID、关联监控和最近交付事件。在 **添加仓库** 中选择 GitHub 或 GitLab，填写仓库根目录的 HTTPS 地址。单仓多服务时，每行填写一个相对路径或 glob 模式，例如 `services/checkout/**`。留空表示整个仓库。
3. 在 **添加流水线** 中填写流水线 ID `github-checkout-prod` 和可信基础 URL `https://github.com/acme/shop/actions/runs`。保存后重新查看发布，检查仓库、提交、拉取请求和流水线运行链接。

只确认自己控制或已核实的地址。关联对**该实体的所有部署**生效。不同流水线使用不同 ID，基础 URL 尽量收窄到能覆盖本流水线运行记录的路径。目录里的仓库建议和流水线指纹需要审核并保存。上报事件或导入目录定义不能自动授予链接信任。移除关联后，历史记录仍然保留。

- **仓库链接**要求事件中的仓库与已确认仓库匹配。GitHub 使用 `组织或用户/仓库`，GitLab 支持子组，两者都支持企业自建域名。完整的 40 位或 64 位 SHA 才能生成提交链接。`pullRequest` 用于打开 GitHub PR 或 GitLab MR。
- **流水线链接**要求 `pipelineId` 完全匹配。`runUrl`、`jobUrl` 和 `deploymentUrl` 分别校验，必须等于可信基础 URL，或位于其下一级及更深路径。以上示例不会信任 `/actions/runs-other`。
- **URL 格式**也适用于尚未确认的事件字段。使用最长 2,048 个字符的绝对 HTTPS 地址，不带凭据、查询串、片段、百分号编码、空路径段、`.` 或 `..`。流水线路径段可用英文字母、数字和 `._-~`。建议使用去掉末尾斜杠和 `.git` 的仓库地址。HertzBeat 在本地拼接链接，不会拉取源代码或验证远程提交是否存在。

### 通过 API 管理关联

先用 `GET /api/entities/{entityId}/code-locations` 读取当前设置。向同一路径发送 `PUT` 时，正文只包含 `locations` 和 `pipelines`。**两个数组都将全量替换**，请基于读取的设置合并修改，保留已有仓库的 ID，新增仓库时省略 `id`。以下示例适用于没有其他关联的实体。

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

每个实体最多关联 32 个不重复的仓库和 32 条 ID 唯一的流水线。每个仓库都要提供 `paths` 数组，最多 32 个相对路径模式，每项最多 512 个字符。`[]` 表示整个仓库。单独移除仓库可用 `DELETE /api/entities/{entityId}/code-locations/{locationId}`。移除流水线则从全量替换列表中删去相应项。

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

开头的示例使用原生格式。未使用的可选字段直接省略。未知的原生字段、重复键、空白字符串、首尾空白和控制字符都会被拒绝。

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

在 **告警中心** 点击告警名称旁的 **调查**。如果聚合了多条告警，按实例、时间和编号选择具体记录。调查页默认查看该条告警前后各 15 分钟。缺少有效时间的记录仍可展开查看详情。

1. 核对服务、命名空间、环境、时区和告警时刻。唯一匹配时，摘要显示截至告警时最近的成功发布。如果有多个候选，点击 **查看服务变更**，选择对应的部署。
2. 如果某版本出现异常，先看失败请求数和总请求数。**其他请求** 指同一服务范围、同一时间窗内除该版本以外的请求。回滚后，当前版本可能已经恢复，但窗口内仍保留其他版本的失败请求。
3. 有失败样本时，点击 **打开失败链路**，核对出错 Span 的版本、仓库和提交。链路观测在同一版本下确认了仓库与提交的配对，且仓库已受信任时，可直接打开提交。点击 **返回发布与变更**，继续查看原时间窗。
4. 查看关联监控截至告警时的最近采集结果，结合指标、链路和日志判断影响。主动监控能验证服务可用性，具体运行的代码还需用遥测和发布记录核对。切换到其他发布后，点击 **返回告警时的发布** 可恢复原选择。

## 如何读懂时间线

- 页面默认选中告警时刻或之前最近的一次成功发布。没有告警时，以窗口结束时间为准。如果该毫秒内有多条成功记录，即使版本号相同，也需要手动选择一条。点击其他标记或记录可查看失败和回滚。`previous` 是窗口开始前最后一条通过交付接口上报的成功记录。如果该时刻有多条成功记录，接口不指定其中任何一条。请扩大时间窗查看这些事件。
- 展开 **观测到的版本** 中的条目，查看各 `service.version` 来自哪些信号。接口将 `traces`、`logs`、`metrics` 合并到 `versions[].signals`，`firstSeen` 和 `lastSeen` 是窗口内首次、末次观测时间。`revisions` 列出观测到的仓库与 SHA 组合，每组也有自己的 `signals`。滚动发布期间可能同时观测到多个版本。
- 只有同一条资源中的仓库地址和提交号才会配对。如果发布事件与遥测的同一版本 SHA 冲突，页面会保留候选提交，并停用自动 Git 对比。请先核对实际制品和源码提交，再判断发布是否与故障有关。
- `trend` 汇总所选服务部署各版本的 SERVER Span。仅有样本的时间桶才返回数据，包括桶起点 `time`（毫秒）、`requests`、`errors` 和可选的 `latencyP95Ms`。从 `start` 起按 `max(1, ceil((end - start) / 24))` 毫秒分桶，包含结束时刻，因此最多可能出现第 25 个点。缺失的桶保留空档，不做插值，缺失的延迟也不补零。
- GreptimeDB 中的 OTLP 日志若以支持的两种 CDEvents 类型之一作为事件名，会单独出现在 `deployments` 中。它们使用相同的资源身份，可携带资源属性 `service.version` 和日志属性 `log.record.uid`。同一次部署同时通过日志和交付接口上报时，可能出现两个标记。仅有这些部署标记不会被计为运行时版本观测。
- 页面时间窗最长 24 小时，变更 API 最长 30 天，包含起止时刻。窗口内通过交付接口上报的事件最多返回最新 100 条。候选身份或其他证据达到上限也可能使 `truncated` 为真。请缩短窗口或精确指定部署。

### 比较两次发布

选择 **比较版本**，指定 **基准版本** 和 **对比版本**，查看版本汇总、端点变化和已观测错误类型。同一时间窗内需要至少两个不同版本的链路数据才能比较，参与对比的版本名最多 128 个字符。只有日志或指标的版本仍会列在 **观测到的版本** 中。请求总量和延迟需要 SERVER Span 数据。

如果两个版本都有链路数据，页面优先使用上一次不同版本的成功发布作为基准。否则请先核对两个版本选择框，再解读差异。仓库已确认且提交唯一时，可分别查看两端的提交。

**查看 Git 差异** 还要求结果未截断，两个版本在同一已确认仓库中各自对应唯一的完整 SHA，且两个 SHA 不同。链接直接比较两次部署的代码（`基准提交..对比提交`）。排查回滚时，将回滚前的版本设为基准，将恢复的版本设为对比，即可查看撤销了哪些修改。即使没有 Git 链接，也可以比较符合条件的版本表现。

若 `signals` 中没有指标，请检查时序是否保留 `service_version` 和匹配的服务名、命名空间、环境标签。需要提交证据时，同一个样本还应保留 `vcs_repository_url_full` 和 `vcs_ref_head_revision` 或 `git_commit_sha`。

## 按版本排查错误

选择有日志记录的成功发布，点击 **排查可疑提交**。只有一个匹配的问题时，页面会直接打开详情。有多个问题时，请对照失败请求的错误信息和堆栈选择。

也可打开 **关联证据 → 日志 → 错误问题**，核对 **发布版本** 筛选值。面板按日志资源的 `service.version` 筛选错误记录。没有选中版本或版本超过面板的 256 字符上限时，先检查实际筛选条件。其他服务异常信息仍可能覆盖整个时间窗。

问题详情里的 **疑似引入提交** 依据该问题首次留存的错误，时间可能早于当前选择。要定位源码行，管理员还需在 HertzBeat 服务器上单独提供 Git 和原应用项目可信、完整的本地仓库。确认网页链接不会克隆、更新或授权访问本地仓库。

请在发布提交中打开堆栈指向的文件和行号，核对最后修改这行代码的候选提交。如果候选提交旁有 **查看 Git 差异**，请先核对两端版本号。链接会对比上一个成功发布的不同版本与当前所选版本。如果两版都已包含这次修改，请继续排查输入、配置和依赖的变化。

生成源码链接需要已确认的仓库、由对应版本的日志佐证的唯一提交，且筛选后的首次错误与归因样本一致。如果更早的错误在筛选范围外，请单独查看首条样本。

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
          path: /srv/git/shop
          runtime-root: /app
          source-directory: services/checkout
```

- 每组工作区、来源类型、命名空间和服务只映射一个仓库。使用服务端可读的绝对路径，单独维护仓库历史。部署提交必须在本地存在且能从 `HEAD` 追溯到，不支持浅克隆。
- 对 Python 或未压缩的 JavaScript，示例会把堆栈里的 `/app/pay.py` 映射到仓库中的 `services/checkout/pay.py`。对于 Java，将 `source-directory` 设为包根目录，例如 `services/checkout/src/main/java`。
- 保留唯一的 `log.record.uid`、日志资源上的发布版本和无歧义的完整小写部署 SHA，以及带文件和行号的堆栈，例如 `exception.stacktrace`。系统在首次错误前 90 天内寻找最近修改堆栈行的候选提交。请结合原始错误核实原因。

## 排障

| 现象 | 检查项 |
| --- | --- |
| HTTP 400、413 或 415 | 核对字段类型、事件结构、请求大小和 Content-Type。移除查询参数和二进制模式请求头。使用平台提供的干净 HTTPS 网页地址。 |
| HTTP 401 或 403 | 检查 Bearer 令牌、过期时间、角色、访问范围和工作区。OTLP 接入令牌不能写发布事件。 |
| 上报返回 HTTP 409 或 503 | 409 时将待发送文件与首次发送的文件比较。503 时先恢复存储，再原样重投。 |
| 查不到记录或环境不对 | 检查工作区、毫秒单位、时区和各项身份字段。用上面的 GET 精确回查。告警信息不全时，可用 `serviceName` 和 `resolve=true` 查找候选，再去掉 `resolve` 按选定身份查询。 |
| `ambiguous` 或 `unbound` | 暂未选中发布。选择对应部署，或排查重复登记、手工关联和监控绑定。已登记服务用 `entityId`，只附加已核实的 OTel 字段。按监控查时单独使用 `monitorId`，确保只有一个有效服务绑定，且标签与注解一致。 |
| 运行时观测暂不可用 | `telemetry: unavailable` 时仍可能有交付历史或部分观测。检查 GreptimeDB 和导出器。查询成功但没有观测版本时，检查流量、采样和资源属性。 |
| 链接或版本差异不可用 | 检查实体归属、已确认地址、流水线 ID 和完整 SHA。查看 Git 差异时，选择两个有链路数据的版本，确保结果完整，且两个版本在同一已确认仓库中各有唯一、彼此不同的提交。 |

# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.

"""Reject missing cases and unproven signals. Only typed test artifacts leave the runner."""

import csv
import json
import re
import shutil
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import assets
import operations
import sdk
from plan import (
    CONTRIB,
    DIRECT,
    HYBRID,
    PATHS,
    ROUNDS,
    SIGNALS,
    VIA_COLLECTOR,
    browser_cases,
    catalog_gaps,
    coverage,
    groups,
    jobs,
)
from versions import (
    DEPS,
    GO,
    GREPTIME,
    REQUIRED,
    ROOT,
    TARGETS,
    candidate,
    policy,
    require,
    save,
    sha,
    source,
)

CASES = {case: r for r in PATHS for case in r.cases}
SAFE = re.compile(r"[a-zA-Z0-9_.-]+")
SECRET = re.compile(
    rb"(?i)bearer(?:\s+|%20)\S+|eyJ[\w-]{10,}\.[\w-]+\.|(?:set-cookie|cookie|password|authorization)\s*[:=]"
)
BAD = (KeyError, ValueError, TypeError, OSError, IndexError)


def load(path):
    return json.loads(path.read_text())


def validate_rows(rows, service, window, signal):
    stamps = set()
    for row in rows:
        stamp = int(row["greptime_timestamp"]) if signal == "metrics" else int(row["timestamp"]) // 1_000_000
        stamps.add(stamp)
        require(
            window["start"] <= stamp <= window["end"] and row["service_name"] == service["name"],
            "Unrelated data",
        )
        if signal == "metrics":
            require(
                row["service_namespace"] == service["namespace"]
                and row["deployment_environment_name"] == service["environment"]
                and row["service_instance_id"] == service["serviceInstanceId"]
                and row["hertzbeat_workspace_id"] == "default",
                "Unscoped metric",
            )
        else:
            attrs = row["resource_attributes"]
            if isinstance(attrs, str):
                attrs = json.loads(attrs)
            require(
                attrs["service.namespace"] == service["namespace"]
                and attrs["deployment.environment.name"] == service["environment"]
                and attrs["service.instance.id"] == service["serviceInstanceId"]
                and attrs["hertzbeat.workspace_id"] == "default",
                "Unscoped log or trace",
            )
    return stamps


def validate_readback(root, file, guide):
    prefix = file.name.removesuffix("-explore.json")
    data = load(file)
    sample = data["sample"]
    signal = sample["signal"]
    service = guide["service"]
    window = data["range"]
    require(
        data["service"] == service and data["status"] == 200 and re.fullmatch("[a-f0-9]{64}", data["sha256"]),
        "Bad Explore response",
    )
    require(
        prefix.endswith("-" + signal) and 0 <= window["end"] - window["start"] <= 120_000, "Bad query window"
    )
    suffix = prefix.removesuffix("-" + signal)
    receipt = load(root / "facts" / (suffix + "-receipt.json"))
    refreshed = root / "facts" / (suffix + "-refreshed-" + signal + "-receipt.json")
    if refreshed.is_file():
        receipt = load(refreshed)
    require(
        receipt["context"]["service"] == service
        and receipt["context"]["startedAt"] == window["start"]
        and receipt["context"]["recipeId"] == guide["recipe"]
        and receipt["context"]["platform"] == guide["platform"]
        and receipt["context"]["environment"] == "vm"
        and receipt["context"]["intakeProfileId"] == guide["intakeProfileId"]
        and window["end"] == min(receipt["detectedAt"], receipt["context"]["windowEndAt"])
        and receipt["signals"][signal]["status"] == "received",
        "Unrelated receipt",
    )
    for name in ("href", "query"):
        url = urlparse(data[name])
        require(not url.netloc and url.path.startswith("/"), "External evidence link")
        args = parse_qs(url.query)
        if name == "href":
            require(
                url.path == "/explore"
                and args.get("signal") == [signal]
                and args.get("intakeProfileId") == [guide["intakeProfileId"]],
                "Wrong Explore destination",
            )
        elif signal == "metrics":
            require(
                url.path == "/api/ingestion/otlp/metrics/console" and args.get("query") == [sample["metric"]],
                "Wrong Explore metric",
            )
        else:
            require(url.path == "/api/" + signal + "/list", "Wrong Explore endpoint")
        expect = {
            "serviceName": service["name"],
            "serviceNamespace": service["namespace"],
            "environment": service["environment"],
            "instance": service["serviceInstanceId"],
            **window,
        }
        require(all(args.get(k) == [str(v)] for k, v in expect.items()), "Unscoped Explore query")
    require((root / "screens" / (prefix + ".png")).stat().st_size > 0, "No browser evidence")
    for kind in ("", "-refreshed"):
        path = root / "facts" / (suffix + kind + "-" + signal + "-sql.json")
        if not path.exists():
            continue
        read = load(path)
        if read["range"] != window:
            continue
        require(
            read["sample"] == sample and read["service"] == service and read["rows"] and not read["empty"],
            "Wrong SQL scope",
        )
        require(read["sql"].startswith("SELECT ") and service["name"] in read["sql"], "Bad readback")
        latest = receipt["signals"][signal]["lastReceivedAt"]
        require(read["latest"] == latest and window["start"] <= latest <= window["end"], "Bad last receipt")
        stamps = validate_rows(read["rows"], service, window, signal)
        if sample.get("last") is not False:
            require(latest in stamps, "No record for the receipt time")
        if "exclude" in sample:
            require(sample["exclude"] not in json.dumps(read["rows"]), "Excluded data was ingested")
        if signal == "metrics":
            require('FROM "' + sample["metric"] + '"' in read["sql"], "Wrong metric")
            if "value" in sample:
                require(sample["value"] in [r["greptime_value"] for r in read["rows"]], "Wrong metric value")
        else:
            require(sample.get("marker") or sample.get("traceId"), "No unique log or span")
            require("FROM hertzbeat_otlp_" + signal + " " in read["sql"], "Wrong SQL table")
            require(
                any(
                    (
                        sample.get("marker", "") in str(r.get("body", r.get("span_name")))
                        or sample.get("detail")
                        and sample["marker"] in str(r.get("span_attributes"))
                    )
                    and ("traceId" not in sample or r["trace_id"] == sample["traceId"])
                    for r in read["rows"]
                ),
                "Wrong record",
            )
        return signal, suffix
    raise ValueError("No matching SQL window")


def validate_process(files, arch, build):
    processes = [load(p) for p in sorted(files)]
    require(processes and processes[-1].get("stopped"), "No clean stop")
    children = []
    for row in processes:
        if row.get("stopped"):
            continue
        fresh = build["fresh"]
        require(
            row["native_arch"] == arch and row["java"] == row["ppid"] and row["go"] != row["java"],
            "Wrong JVM or CPU",
        )
        require(
            row["hashes"] == [fresh["sha256"]] * 4 and all(row[key] == val for key, val in fresh.items()),
            "Runtime provenance mismatch",
        )
        children.append((row["java"], row["go"]))
    require(len(children) > 0 and len({g for _, g in children}) == len(children), "Missing Go process")
    return children


def executable(name, arch):
    return assets.pin(name, arch)["executableSha256"]


def check_versions(framework, arch, wire, versions):
    """Check the versions measured inside the actual process or installed client."""
    runtime = versions.get("runtime", "")
    if framework in sdk.SDK:
        valid = sdk.VERSIONS[framework] in runtime and versions.get("sdk") == sdk.SDK[framework]
    elif framework == "dotnet":
        valid = runtime == "Microsoft.AspNetCore.App 10.0.16" and versions.get("agent") == "1.20.0"
    elif framework in {"java", "spring"}:
        valid = (
            runtime.startswith('openjdk version "25.0.5.1"')
            and versions.get("agent") == "2.34.0"
            and versions.get("agentSHA256") == assets.pin("java-agent", arch)["sha256"]
        )
    elif framework in {"node", "express"}:
        valid = (
            runtime == "v22.24.0"
            and versions.get("express") == "5.3.0"
            and versions.get("@opentelemetry/api") == "1.10.0"
            and versions.get("@opentelemetry/auto-instrumentations-node") == "0.84.1"
        )
    elif framework == "go":
        valid = runtime == f"go version go{GO} linux/{arch}" and versions.get("modules") == [
            "go.opentelemetry.io/otel@v1.48.0",
            "go.opentelemetry.io/otel/sdk@v1.48.0",
            "go.opentelemetry.io/otel/sdk/metric@v1.48.0",
            "go.opentelemetry.io/otel/sdk/log@v1.48.0",
            "go.opentelemetry.io/contrib/exporters/autoexport@v0.73.0",
        ]
    elif framework in {"django", "flask"}:
        pins = dict(
            re.findall(
                r"^([\w.-]+)==([\w.-]+)",
                Path(__file__).with_name("python-preview.txt").read_text().lower(),
                re.MULTILINE,
            )
        )
        packages = (
            framework,
            "opentelemetry-distro",
            "opentelemetry-exporter-otlp",
            "opentelemetry-instrumentation-logging",
        )
        valid = runtime.startswith("Python 3.12.") and all(versions.get(n) == pins[n] for n in packages)
    elif framework in {"php", "laravel"}:
        deps = versions.get("packages", {})
        plugin = "open-telemetry/opentelemetry-auto-"
        valid = (
            runtime.endswith(" 1.5.0")
            and deps.get("open-telemetry/sdk") == "1.19.0"
            and (wire != "grpc" or deps.get("grpc/grpc") == "1.86.0")
            and (
                deps.get(plugin + "psr18") == "1.5.0"
                if framework == "php"
                else deps.get(plugin + "laravel") == "1.12.0" and deps.get("laravel/framework") == "13.47.0"
            )
        )
    else:
        valid = False
    require(valid, "Different runtime or instrumentation version")


def validate_relay(proof, tag, arch):
    p = load(proof / (tag + "-contrib.json"))
    require(
        p["pid"] > 0
        and p["exe"] == "otelcol-contrib"
        and p["hasRelayToken"] is True
        and p["sha256"] == executable("contrib", arch),
        "Missing authenticated Contrib process",
    )


def validate_client(proof, tag, case, arch, route, matches):
    def fact(key):
        return load(proof / f"{tag}-{key}.json")

    def process(key, name, artifact):
        p = fact(key)
        require(
            p["pid"] > 0 and p["exe"] == name and p["sha256"] == executable(artifact, arch),
            "Missing client executable evidence",
        )
        return p["pid"]

    wire = "grpc" if case.endswith("-grpc") else "http"
    if route.path in {DIRECT, VIA_COLLECTOR}:
        client = fact("runtime")
        require(
            client["arch"] == arch
            and client["tag"] == tag
            and client["versions"]
            and client["framework"] == case.split("-")[0]
            and client["protocol"] == ("grpc" if wire == "grpc" else "http/protobuf"),
            "Wrong SDK or transport",
        )
        check_versions(client["framework"], arch, wire, client["versions"])
        trace_ids = set()
        for signal, prefix in matches:
            sample = load(proof / (prefix + "-" + signal + "-explore.json"))["sample"]
            if signal in {"logs", "traces"}:
                trace_ids.add(sample["traceId"])
            if signal == "metrics":
                if route.source in {"java", "nodejs", "dotnet", "python", "go"}:
                    metric, value = "http_server_request_duration_seconds_count", 1
                    if route.source == "python":
                        metric = "http_server_duration_milliseconds_count"
                    if route.source == "go":
                        metric, value = "hb_order_response_size", client["versions"].get("value")
                    require(
                        sample.get("metric") == metric
                        and type(value) is int
                        and value > 0
                        and type(sample.get("value")) is int
                        and sample["value"] == value,
                        "Wrong order metric",
                    )
                elif "value" in client:
                    require(client["value"] == sample["value"], "Wrong sample measurement")
        require(
            len(trace_ids) == 1
            and re.fullmatch(r"[0-9a-f]{32}", next(iter(trace_ids)))
            and "0" * 32 not in trace_ids
            and (client["traceId"] in trace_ids or route.source == "python" and client["traceId"] is None),
            "Broken trace correlation",
        )
    if route.path == CONTRIB:
        validate_relay(proof, tag, arch)
        if route.source == "opentelemetry_collector":
            require(fact("send-" + wire)["wire"] == wire, "Wrong Contrib transport")
        if route.source == "logstash":
            process("jvm", "java", "logstash")
        if route.source in ("fluentd", "fluent_bit"):
            process(
                "sender", "ruby" if route.source == "fluentd" else "fluent-bit", route.source.replace("_", "-")
            )
            require(len(fact("cursor")["rows"]) == 2, "Inconsistent log delivery")
    if case.startswith("quick-"):
        require("v0.167.0" in fact("telemetrygen")["module"], "Wrong telemetrygen")
    if case == "powershell":
        require(
            fact("native")["version"] == {"version": "7.7.1", "linux": True, "arch": "Arm64"}
            and fact("native")["sha256"] == executable("pwsh", arch)
            and fact("first-point")
            and fact("second-point"),
            "Missing Linux process measurements",
        )
    if case == "nginx":
        process("nginx", "nginx", "nginx")
        sent = fact("requests")
        rows = fact("received-logs-sql")["rows"]
        require(
            f'"GET /{tag}-before HTTP/1.1" 204 ' in sent["before"]
            and f'"GET /{tag}-access HTTP/1.1" 204 ' in sent["access"]
            and len(rows) == 1
            and rows[0]["body"] == sent["access"],
            "Missing, unrelated or duplicated NGINX access line",
        )
    if case == "vector":
        require(
            process("vector1", "vector", "vector") != process("vector2", "vector", "vector"),
            "No Vector restart",
        )
        lines = [json.loads(r["body"])["message"] for r in fact("offset-final")["rows"]]
        require(
            sorted(lines) == [tag + "-offline", tag + "-resumed", tag + "-start"]
            and fact("installation")
            and fact("offset")["bytes"] > 0,
            "Vector replay or lost line",
        )


def validate_guide(root, tag, arch, profile="server-direct"):
    guide = load(root / "facts" / (tag + "-guide.json"))
    require(
        guide["platform"] == "linux_" + arch
        and guide["service"]["name"] == tag
        and guide["intakeProfileId"] == profile
        and guide["hashes"],
        "Missing copied template or wrong destination",
    )
    require(
        all(re.fullmatch("[0-9a-f]{64}", value) for value in guide["hashes"].values()), "Unverified clipboard"
    )
    require((root / "screens" / (tag + "-guide.png")).stat().st_size > 0, "Missing wizard evidence")
    return guide


def validate_operation(root, case, tag, arch, build):
    def screen(key):
        require((root / "screens" / f"{tag}-{key}.png").stat().st_size > 0, "Incomplete browser operations")

    def read(key):
        return load(root / "facts" / f"{tag}-{key}.json")

    for name in operations.SCREENS[case].split():
        screen(name)
    if case not in operations.MANAGED:
        operations.settings(case, tag, read)
        return
    children = validate_process((root / "facts").glob(tag + "-process-*.json"), arch, build)
    guide = validate_guide(root, tag, arch)
    service = guide["service"]
    if case == "managed-config":
        require(guide["recipe"] == "hertzbeat_file_logs", "Wrong file guide")
        data = operations.managed(tag, read, children)
        for signal in ("logs", "metrics"):
            validate_rows(data[signal]["rows"], service, data["time"], signal)
        validate_readback(root, root / "facts" / (tag + "-updated-logs-explore.json"), guide)
        require(
            read("updated-logs-explore")["sample"]["marker"] == tag + "-revision-3", "Missing earlier revision"
        )
        return
    require(guide["recipe"] == "hertzbeat_hybrid_collector", "Wrong managed guide")
    if case == "collector-state":
        operations.collector(tag, read, children)
        return
    batch = read("scoped-orders")
    primary = operations.order_rows(batch, read, service, children)
    receipt = read("orders-receipt")
    request = receipt["context"]
    operations.same(
        request,
        service=service,
        recipeId=guide["recipe"],
        intakeProfileId=guide["intakeProfileId"],
        platform=guide["platform"],
        environment="vm",
    )
    window = {"start": request["startedAt"], "end": min(request["windowEndAt"], receipt["detectedAt"])}
    require(0 <= window["end"] - window["start"] <= 120_000, "Invalid receipt")
    for signal in SIGNALS.values():
        result = read("orders-" + signal)
        stamps = validate_rows(result["rows"], service, window, signal)
        outcome = receipt["signals"][signal]
        require(
            window == result["time"]
            and outcome["status"] == "received"
            and outcome["lastReceivedAt"] in stamps,
            "Unrelated order receipt",
        )
    if case == "service-map":
        pages = read("callers")
        calls = pages["calls"]
        caller_scope = {**service, "environment": "pages-" + tag}
        operations.same(
            calls,
            go=batch["go"],
            checkout=tag,
            namespace=batch["namespace"],
            primary=caller_scope["environment"],
        )
        require(
            pages["input"] == caller_scope
            and "FROM hertzbeat_otlp_traces " in pages["sql"]
            and re.fullmatch("[a-f0-9]{64}", calls["digests"]["traces"])
            and 0 < calls["end"] - calls["start"] <= 120_000,
            "Wrong caller batch",
        )
        validate_rows(pages["rows"], caller_scope, calls, "traces")
        by_id = {row["trace_id"]: row for row in pages["rows"]}
        require(len(by_id) == len(pages["rows"]) == 26, "Missing server spans")
        for record in calls["records"]:
            operations.same(
                record,
                environment=calls["primary"],
                service=tag,
                serviceNamespace=batch["namespace"],
                httpStatus=200,
            )
            row = by_id[record["traceId"]]
            operations.same(row, span_id=record["spanId"], span_name="POST /checkout")
            attributes = row["span_attributes"]
            require(
                attributes["demo.order.id"] == record["orderId"]
                and attributes["http.response.status_code"] == 200,
                "Wrong caller order",
            )
        operations.edge_pages(calls, read)
    operations.scope(case, batch, primary, read, screen)


ALL_SIGNALS = tuple(SIGNALS.values())


def check_empty(read, service, phase, signals=ALL_SIGNALS):
    window = None
    for signal in signals:
        row = read(f"{phase}-{signal}-sql")
        require(
            row["rows"] == []
            and row["empty"] is True
            and row["sample"]["signal"] == signal
            and row["service"] == service
            and service["name"] in row["sql"]
            and row["sql"].startswith("SELECT "),
            "Unproven absence in the requested scope",
        )
        window = window or row["range"]
        require(
            row["range"] == window and 0 < window["end"] - window["start"] <= 120_000, "Wrong negative window"
        )
    return window


def check_sender(read, phase, wire, signals=ALL_SIGNALS):
    batch = read("send-" + phase)
    port = 4317 if wire == "grpc" else 4318
    require(
        batch["wire"] == wire
        and batch["endpoint"] == f"127.0.0.1:{port}"
        and sorted(s["signal"] for s in batch["sent"]) == sorted(signals)
        and all(re.fullmatch(r"[0-9a-f]{64}", s["sha256"]) for s in batch["sent"]),
        "Missing OTLP delivery attempt",
    )
    return batch


def check_negative(case, service, read):
    if case == "idle":
        idle = read("waiting")
        require(
            idle["polls"] >= 2
            and idle["deadline"] == idle["startedAt"] + 120_000
            and idle["restartedAt"] >= idle["deadline"]
            and all(idle[k]["logs"]["status"] == "waiting" for k in ("before", "after")),
            "No complete idle window",
        )
        return
    if case in ("revoked", "unreachable"):
        rejection = read(case)
        context = rejection["context"]
        require(
            rejection["upstreamRefused"]
            and context["service"] == service
            and all(rejection["signals"][s]["status"] == "waiting" for s in ALL_SIGNALS),
            "Missing upstream rejection",
        )
        window = check_empty(read, service, case)
        require(window["start"] == context["startedAt"], "Rejection outside the detection window")
        for wire in ("http", "grpc"):
            batch = check_sender(read, "rejected_" + wire, wire)
            require(window["start"] <= batch["time"] <= window["end"], "No attempt in the rejection window")
        return
    require(case == "mismatch", "Unexpected receipt control")
    window = check_empty(read, service, "wrong")
    for i, field in enumerate(("name", "namespace", "environment", "serviceInstanceId", "time")):
        batch = check_sender(read, f"wrong{i}", "http" if i % 2 == 0 else "grpc")
        require(batch["control"] == field, "Incorrect negative control")
        expected = service.copy()
        if field == "time":
            require(batch["time"] < window["start"], "Expected a stale sample")
        else:
            expected[field] += "-other"
        for signal in ALL_SIGNALS:
            other = read(f"counterexample-{i}-{signal}")
            rows = other["rows"]
            require(
                other["identity"] == expected
                and rows
                and other["sample"]["signal"] == signal
                and expected["name"] in other["sql"],
                "Missing out-of-scope control",
            )
            validate_rows(rows, expected, other["range"], signal)
            if signal == "metrics":
                require(
                    batch["metric"] in other["sql"] and batch["value"] in [r["greptime_value"] for r in rows],
                    "Missing counterexample metric",
                )
            else:
                require(batch["traceId"] in [r["trace_id"] for r in rows], "Unrelated counterexample")
    check_sender(read, "partial", "http", ("logs", "traces"))
    check_sender(read, "completion", "grpc", ("metrics",))
    missing = check_empty(read, service, "missing", ["metrics"])
    partial, complete = read("partial-receipt"), read("complete-receipt")
    require(
        partial["signals"]["metrics"]["status"] == "waiting"
        and missing["start"] == partial["context"]["startedAt"] == complete["context"]["startedAt"]
        and all(complete["signals"][s]["status"] == "received" for s in ALL_SIGNALS),
        "Partial receipt incorrectly counted as complete",
    )


def check_file(case, tag, service, read):
    check_empty(read, service, "idle", ["logs"])
    data = read("file-positions" if case == "file" else "permission")
    if case == "file":
        expected = [tag + "-" + name for name in ("initial", "offline", "resumed")]
    else:
        expected = [tag + "-readable"]
        require(
            data["mode"] == "0200"
            and data["reason"] == "EACCES"
            and data["denied"] == tag + "-no-read"
            and data["control"] == expected[0],
            "Missing explicit permission failure",
        )
    rows = data["rows"]
    require(
        service["name"] in data["sql"] and sorted(row["body"] for row in rows) == sorted(expected),
        "Unexpected file replay, skipped line or denied read",
    )
    window = data["range"]
    require(
        window["start"] == read("received-receipt")["context"]["startedAt"]
        and window["end"] >= read("resumed-receipt" if case == "file" else "received-receipt")["detectedAt"],
        "File query excludes part of the detection window",
    )
    validate_rows(rows, service, window, "logs")


def check_scrapes(read):
    for phase, up in (("unreachable", 0), ("empty", 1)):
        data = read(phase)
        rows = data["rows"]
        require(
            data["signals"]["metrics"]["status"] == "waiting"
            and all(r["table_name"] == "up" or r["table_name"].startswith("scrape_") for r in rows)
            and next((r["greptime_value"] for r in rows if r["table_name"] == "up"), None) == up,
            "Scraper health cannot substitute for a business metric",
        )
    scrapes = read("scrapes")
    requests, metric = scrapes["requests"], scrapes["metric"]
    require(
        len(requests) >= 4 and any("value" not in r for r in requests), "Missing unsuccessful scrape controls"
    )
    samples = [read(f"{phase}-metrics-sql")["sample"] for phase in ("business", "restarted")]
    require(
        all(
            s["metric"] == metric
            and any(r["path"] == "/metrics" and r.get("value") == s["value"] for r in requests)
            for s in samples
        )
        and samples[0]["value"] != samples[1]["value"],
        "Same scrape reused after restart",
    )


def validate_round(root, case, tag, arch, build):
    if case in operations.SCREENS:
        return validate_operation(root, case, tag, arch, build)
    proof = root / "facts"
    if case.startswith("directory-"):
        require(
            (root / "screens" / (tag + "-directory.png")).is_file() and load(proof / (tag + "-sources.json")),
            "Missing directory",
        )
        return
    if case == "unsupported":
        rejections = load(proof / (tag + "-rejections.json"))["outcomes"]
        require(
            len({tuple(sorted(r.items())) for r in rejections}) == 104
            and all(r["code"] == 1 for r in rejections),
            "Missing invalid selection",
        )
        return
    external = case == "swift-external"
    guide = validate_guide(root, tag, arch, "external-none" if external else "server-direct")
    route = CASES.get(case)
    if external:
        egress = validate_guide(root, tag + "-egress", arch)
        require(
            egress["recipe"] == "opentelemetry_collector" and "configure_exporter" in egress["hashes"],
            "Wrong outbound guide",
        )
        validate_relay(proof, tag + "-egress", arch)
    if case in ("swift", "swift-external"):
        client = load(proof / (tag + "-runtime.json"))
        pin = load(Path(__file__).with_name("examples.json"))["swift"]["anonymous" if external else "example"]
        require(
            client["anonymous"] is external and client["code"] == guide["hashes"]["sdk_example"] == pin,
            "Swift example does not match the selected profile",
        )

    def read(name):
        return load(proof / f"{tag}-{name}.json")

    if not route:
        check_negative(case, guide["service"], read)
        if case != "idle":
            validate_process(proof.glob(tag + "-process-*.json"), arch, build)
        phases = {
            "mismatch": {"partial": ("logs", "traces"), "complete": ("metrics",)},
            "revoked": {"valid": ALL_SIGNALS},
        }
        for phase, signals in phases.get(case, {}).items():
            for signal in signals:
                validate_readback(root, proof / f"{tag}-{phase}-{signal}-explore.json", guide)
        return
    require(route.recipe == guide["recipe"] and route.offered(arch), "Wrong guide")
    require(guide.get("signals") == route.statuses(arch, "vm"), "Unexpected guide signal levels")
    matches = {validate_readback(root, f, guide) for f in proof.glob(tag + "-*-explore.json")}
    expected = {SIGNALS[k] for k in route.rendered(arch, "vm").upper()}
    require(expected == {signal for signal, _ in matches}, "Missing promised signal")
    validate_client(proof, tag, case, arch, route, matches)
    if route.path == HYBRID:
        children = validate_process(proof.glob(tag + "-process-*.json"), arch, build)
        if case == "nginx":
            check_empty(read, guide["service"], "idle", ("logs",))
        if case in ("permission", "file"):
            check_file(case, tag, guide["service"], read)
        if case == "prometheus":
            check_scrapes(read)
        if case == "otlp":
            check_empty(read, guide["service"], "idle")
            require(
                len(children) == 3 and children[0][0] == children[1][0] != children[2][0],
                "Recovery not proven",
            )
            for phase, wire in (("before", "http"), ("recovered", "grpc"), ("restarted", "http")):
                check_sender(read, phase, wire)
                require(all((s, tag + "-" + phase) in matches for s in expected), "Missing recovery signal")
        if case in ("file", "host", "prometheus"):
            require(len({p for p, _ in children}) >= 2, "No package restart")
            require(
                all(sum(s == signal for s, _ in matches) >= 2 for signal in expected),
                "Missing readback after restart",
            )
    elif list(proof.glob(tag + "-process-*.json")):
        raise ValueError("External source attributed to the managed runtime")


def score(root, arch, group, build):
    expected = groups(arch)[group]
    cases = {c: "missing" for c in expected}
    if not (root / "results.json").exists():
        return cases
    records = load(root / "results.json")
    summary = load(root / "summary.json") if (root / "summary.json").is_file() else {}
    rows = {}
    tags = {}
    for path in (root / "facts").glob("hb-????????-???.json"):
        obj = load(path)
        key = (obj["caseId"], obj["round"])
        require(path.stem == obj["tag"] and key not in tags, "Duplicate or mislabeled browser identity")
        tags[key] = path.stem
    for row in records:
        key = (row["caseId"], row["round"])
        require(
            key not in rows and key[0] in cases and key[1] in range(1, ROUNDS + 1),
            "Unexpected retry, round or case",
        )
        rows[key] = row
    for case in expected:
        for index in range(1, ROUNDS + 1):
            key = (case, index)
            if key not in rows:
                break
            row = rows[key]
            if row["result"] != "passed":
                cases[case] = row["result"]
                break
            try:
                require(
                    not row["retry"]
                    and row["actions"]
                    and all(s["checks"] > 0 and s["passed"] for s in row["actions"]),
                    "Unasserted action",
                )
                validate_round(root, case, tags[key], arch, build)
            except BAD as e:
                print("Incomplete records", case, index, type(e).__name__, e.__traceback__.tb_lineno)
                cases[case] = "incomplete"
                break
        else:
            cases[case] = "passed"
    if (
        summary.get("arch") != arch
        or not summary.get("passed")
        or summary.get("expected") != ROUNDS * len(expected)
        or summary.get("finished") != len(records)
        or summary.get("invalid") != []
    ) and set(cases.values()) == {"passed"}:
        raise ValueError("Missing, partial or inconsistent browser summary")
    return cases


def export(root, proof, work):
    # No private service logs, cookie jars, Playwright traces, raw requests or unsanitized failure text.
    private = [(work / name).read_bytes() for name in ("administrator", "metadata") if (work / name).is_file()]
    for pattern in ("results.json", "summary.json", "facts/*.json", "screens/*.png"):
        for src in root.glob(pattern):
            require(not src.is_symlink() and SAFE.fullmatch(src.name), "Unsafe artifact")
            if src.suffix == ".json":
                value = src.read_bytes()
                require(
                    not SECRET.search(value) and not any(p in value for p in private),
                    "Refusing sensitive output",
                )
            else:
                require(src.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n", "Invalid screenshot")
            dest = proof / "browser" / src.relative_to(root)
            dest.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(src, dest)


def check_build(build, arch, commit):
    policy(build)
    fresh = build["fresh"]
    require(
        build["sha"] == commit == fresh["revision"] and build["arch"] == arch,
        "Build and executable must match the checkout",
    )
    require([build["machine"], build["runner"]] == list(TARGETS[arch][:2]), "Different native runner")
    require(
        build["source"] == source() and build["tools"] == assets.expected(arch, "build"),
        "Different release inputs",
    )
    require(
        fresh["goVersion"] == GO
        and fresh["modules"] == {k: "v" + v for k, v in DEPS.items()}
        and fresh["version"] == "hertzbeat-otel-runtime version " + build["source"]["runtime"],
        "Different executable",
    )
    require(
        build["inputs"]["runtime"] == fresh["sha256"]
        and all(
            re.fullmatch("[0-9a-f]{64}", build["inputs"][name])
            for name in ("edge.tar.gz", "manager.tar.gz", "runtime")
        ),
        "Missing or different input archive",
    )


def check_installation(folder, build, group):
    require(
        load(folder / "downloads.json") == assets.expected(build["arch"], group), "Missing or different tool"
    )
    ident = load(folder / "source.json")
    require(
        all(ident[key] == build[key] for key in ("sha", "source", "required", "arch", "runner", "machine")),
        "Different source checkout",
    )
    service = load(folder / "services.json")
    require(
        service["greptime"] == GREPTIME
        and service["index"] == build["index"]
        and service["greptimeSHA256"] == executable("greptime", build["arch"])
        and service["managerJavaSHA256"] == executable("jre", build["arch"]),
        "Different database, Java executable or web build",
    )
    require(not catalog_gaps(service), "Unaccounted catalog")
    require(load(folder / "inventory.json") == browser_cases(), "Lost browser coverage")


def failure_report(work, stages):
    """Emit only fixed error classes and typed locations. Never copy raw stdout or private service logs."""
    folder = work / "proof"
    folder.mkdir(parents=True, exist_ok=True)
    allowed = {"lock", "package", "inputs", "prepare", "run", "verify"}
    lines = []
    for field in stages:
        name, status = field.split("=", 1)
        require(
            name in allowed and status in ("success", "failure", "cancelled", "skipped", ""), "Invalid phase"
        )
        lines.append(name + " " + (status or "missing"))
    if (folder / "source.json").is_file():
        ident = load(folder / "source.json")
        for key in ("go", "core", "contrib"):
            actual = ident["source"].get(key, "")
            if actual != ident["required"][key] and re.fullmatch(r"[0-9.]+", actual):
                lines.append(key + " " + actual + " differs from release lock")
    report = folder / "browser/results.json"
    if report.is_file():
        for item in load(report):
            if item["result"] == "passed" or item["caseId"] not in browser_cases():
                continue
            line = item.get("diagnostic", {}).get("line")
            lines.append(
                "failed " + item["caseId"] + (" at line " + str(line) if isinstance(line, int) else "")
            )
    for pattern in ("database/private.log", "manager/private.log", "cases/*/client.log"):
        kinds = (
            "OutOfMemoryError",
            "Address already in use",
            "AccessDeniedException",
            "Connection refused",
            "permission denied",
            "No such file or directory",
            "ClassNotFoundException",
            "TimeoutException",
            "UnsatisfiedLinkError",
            "Transport factory not defined",
            "ModuleNotFoundError",
            "BindException",
        )
        for path in work.glob(pattern):
            if path.is_symlink() or not path.is_file():
                continue
            with path.open("rb") as stream:
                stream.seek(max(0, path.stat().st_size - 2000000))
                data = stream.read().lower()
            for kind in kinds:
                count = data.count(kind.lower().encode())
                if count:
                    lines.append(pattern.split("/")[0] + " " + kind + " x " + str(count))
    (folder / "failure.log").write_text("\n".join(lines) + "\n")


def collect(work, arch, group, commit, run, success):
    proof = work / "proof"
    root = ROOT / "web-app/.tmp/release" / run
    results = {case: "missing" for case in groups(arch)[group]}
    valid = False
    try:
        info = candidate(arch, commit)
        save(proof / "source.json", info)
        try:
            policy(info)
        except ValueError:
            results = {case: "blocked-version" for case in results}
            raise
        build = load(proof / "build.json")
        check_build(build, arch, commit)
        export(root, proof, work)
        results = score(proof / "browser", arch, group, build)
        check_installation(proof, build, group)
        valid = success and set(results.values()) == {"passed"}
    finally:
        if not valid and set(results.values()) == {"passed"}:
            results = {c: "job-failed" for c in results}
        record = {"arch": arch, "sha": commit, "group": group, "cases": results, "passed": valid}
        save(proof / "result.json", record)
        print(json.dumps(record))
    require(valid, "Acceptance evidence incomplete")


def aggregate(inputs, output, scope, commit):
    statuses = {}
    digests = {}
    report = []
    # Compare every shard to its producer. A missing build cannot be supplied
    # by another shard, and a second archive for the same CPU cannot qualify.
    for job in jobs(scope):
        arch, group = job["arch"], job["group"]
        folder = inputs / f"telemetry-{arch}-{group}"
        expected = groups(arch)[group]
        result = {case: "missing" for case in expected}
        try:
            record = load(folder / "result.json")
            require(
                record["sha"] == commit and record["arch"] == arch and record["group"] == group, "Wrong shard"
            )
            ident = load(folder / "source.json")
            if (
                not record["passed"]
                and ident["sha"] == commit
                and ident["arch"] == arch
                and any(ident["source"][key] != REQUIRED[key] for key in ("go", "core", "contrib"))
            ):
                result = {case: "blocked-version" for case in expected}
                raise ValueError("Incompatible candidate")
            result = {case: "unverified" for case in expected}
            producer = inputs / f"telemetry-build-{arch}" / "build.json"
            require(sha(producer) == sha(folder / "build.json"), "Different build artifact")
            build = load(producer)
            check_build(build, arch, commit)
            digests[arch] = sha(producer)
            result = score(folder / "browser", arch, group, build)
            check_installation(folder, build, group)
            require(record["cases"] == result and record["passed"] is True, "Incomplete shard")
        except BAD:
            result = {c: "unverified" if status == "passed" else status for c, status in result.items()}
        statuses.update({(arch, k): v for k, v in result.items()})
        report.append({**job, "cases": result})
    valid = len(digests) == 2 and set(statuses.values()) == {"passed"}
    matrix = list(coverage(statuses))
    save(
        output / "matrix.json",
        {
            "sha": commit,
            "scope": scope,
            "packages": digests,
            "passed": valid,
            "jobs": report,
            "coverage": matrix,
        },
    )
    with (output / "matrix.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["sha", *matrix[0]])
        writer.writeheader()
        for row in matrix:
            writer.writerow(
                {
                    "sha": commit,
                    **row,
                    "cases": ",".join(row["cases"]),
                    "caseResults": json.dumps(row["caseResults"], sort_keys=True),
                }
            )
    lines = [
        f"## Linux telemetry · {commit}",
        "",
        "Scope `" + scope + "`. See `matrix.csv` for every source, signal, deployment and CPU.",
        "",
        "| Architecture | Group | Case | Result |",
        "|---|---|---|---|",
    ]
    for job in report:
        for case, status in job["cases"].items():
            lines.append(f"| {job['arch']} | {job['group']} | {case} | {status} |")
    (output / "matrix.md").write_text("\n".join(lines) + "\n")
    require(valid, "Both native architectures must have complete evidence for the requested scope")


if __name__ == "__main__":
    if sys.argv[1] == "failure":
        failure_report(Path(sys.argv[2]), sys.argv[3:])
    elif sys.argv[1] == "collect":
        _, _, path, cpu, shard, revision, tag, status = sys.argv
        collect(Path(path), cpu, shard, revision, tag, status == "success")
    else:
        _, _, folder, dest, mode, revision = sys.argv
        aggregate(Path(folder), Path(dest), mode, revision)

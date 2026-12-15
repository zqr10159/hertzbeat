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

"""Exercise gate behavior with bad evidence. Never use these fixtures to claim runtime coverage."""

import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

import assets
import managed
import operations
import plan
import proof
import versions
import workload
from versions import DEPS, GO, elf, modules, policy, save


class SupervisorTest(unittest.TestCase):
    @patch("managed.time.sleep")
    def test_register_only_after_one_live_packaged_jvm_is_visible(self, pause):
        with (
            patch.object(managed, "supervisors", side_effect=[[], [7, 8], [7], [8]]),
            patch.object(managed, "started", side_effect=[None, "135"]),
        ):
            record = managed.wait_for(managed.supervisor_record, 2)
        self.assertEqual(record, {"java": 8, "javaStart": "135"})
        self.assertEqual(pause.call_count, 3)

    def test_absent_or_ambiguous_jvms_never_qualify(self):
        for pids in ([], [7, 8]):
            with (
                self.subTest(pids=pids),
                patch.object(managed, "supervisors", return_value=pids),
                patch.object(managed.time, "monotonic", side_effect=[0, 1, 3]),
                patch.object(managed.time, "sleep"),
                self.assertRaises(TimeoutError),
            ):
                managed.wait_for(managed.supervisor_record, 2)

    def test_cleanup_unrecorded_start_requires_own_live_jvm(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "startup.log").touch()
            with (
                patch.multiple(
                    managed, case=root, home=root / "edge", pid_record=root / "children.json", create=True
                ),
                patch.object(managed, "supervisors", side_effect=[[7], [7], []]),
                patch.object(managed, "started", side_effect=["135", "135", None]),
                patch.object(managed, "opened", return_value=False),
                patch.object(managed, "emit"),
                patch.object(managed.os, "kill") as kill,
            ):
                managed.stop()
                kill.assert_called_once_with(7, managed.signal.SIGTERM)

    def test_cleanup_never_signals_a_reused_or_ambiguous_pid(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "startup.log").touch()
            for pids in ([7, 8], [7]):
                with (
                    self.subTest(pids=pids),
                    patch.multiple(
                        managed, case=root, home=root / "edge", pid_record=root / "children.json", create=True
                    ),
                    patch.object(managed, "supervisors", return_value=pids),
                    patch.object(managed, "started", side_effect=["135", "136"]),
                    patch.object(managed.os, "kill") as kill,
                    self.assertRaises(AssertionError),
                ):
                    managed.stop()
                kill.assert_not_called()


class SelectionTest(unittest.TestCase):
    def test_matrix_only_selects_native_linux(self):
        self.assertEqual({"amd64": "ubuntu-24.04", "arm64": "ubuntu-24.04-arm"}, plan.RUNNERS)
        self.assertEqual(["critical", "critical"], [x["group"] for x in plan.jobs("critical")])
        jobs = plan.jobs("full")
        for arch, runner in plan.RUNNERS.items():
            groups = plan.groups(arch)
            self.assertEqual(set(groups), {j["group"] for j in jobs if j["runner"] == runner})
            cases = [name for names in groups.values() for name in names]
            self.assertEqual(len(set(cases)), len(cases))
            for key in ("otlp", "prometheus", "host", "file", "permission", "unsupported"):
                self.assertIn(key, groups["critical"])
            self.assertNotIn("go_ebpf_preview", cases)
            self.assertEqual("vector" in cases, arch == "arm64")

    def test_python_compatibility_never_upgrades_the_logging_preview(self):
        for route in (r for r in plan.ROUTES if r.source == "python"):
            recipe = {
                "id": route.recipe,
                "platforms": ["linux_amd64", "linux_arm64"],
                "environments": ["vm", "docker", "kubernetes"],
                "signals": {"metrics": "supported", "logs": "preview", "traces": "supported"},
            }
            data = {"recipes": [recipe], "sources": []}
            self.assertNotIn(route.recipe + " signals", plan.catalog_gaps(data))
            recipe["signals"]["logs"] = "supported"
            self.assertIn(route.recipe + " signals", plan.catalog_gaps(data))
            for arch in plan.RUNNERS:
                for env in ("vm", "docker", "kubernetes"):
                    self.assertEqual("preview", route.statuses(arch, env)["logs"])
            rows = [
                r
                for r in plan.coverage({("arm64", c): "passed" for c in route.cases})
                if r["recipe"] == route.recipe and r["deployment"] == "vm" and r["arch"] == "arm64"
            ]
            self.assertEqual(3, len(rows))
            self.assertEqual({"preview-only"}, {row["state"] for row in rows})

    def test_go_logs_are_scoped_to_the_only_proven_host_variant(self):
        go = next(r for r in plan.ROUTES if r.recipe == "go_go_generic_sdk")
        self.assertEqual("supported", go.statuses("arm64", "vm")["logs"])
        self.assertEqual("preview", go.statuses("arm64", "docker")["logs"])
        self.assertEqual("preview", go.statuses("amd64", "vm")["logs"])

    def test_manual_groups_cover_every_browser_operation_on_both_architectures(self):
        cases = {case for group in plan.UI_SCENARIOS.values() for case in group}
        self.assertEqual(cases, set(operations.SCREENS))
        for cpu in plan.RUNNERS:
            shards = plan.groups(cpu)
            for group in plan.UI_SCENARIOS:
                self.assertEqual(set(shards[group]), set(plan.UI_SCENARIOS[group]))
            self.assertTrue(cases.isdisjoint(shards["critical"]))
            self.assertEqual(cpu == "arm64", "swift-external" in shards.get("swift", []))

    def test_swift_direct_and_forwarded_are_separate_results(self):
        for case, path in (("swift", plan.DIRECT), ("swift-external", plan.VIA_COLLECTOR)):
            passed = [r for r in plan.coverage({("arm64", case): "passed"}) if r["state"] == "passed"]
            self.assertEqual(
                {(r["path"], r["signal"]) for r in passed}, {(path, s) for s in plan.SIGNALS.values()}
            )
            self.assertTrue(all(r["arch"] == "arm64" and r["deployment"] == "vm" for r in passed))

    def test_anonymous_swift_must_not_receive_the_relay_credential(self):
        service = {"name": "checkout", "namespace": "orders", "environment": "lab", "serviceInstanceId": "one"}
        block = """export OTEL_EXPORTER_OTLP_ENDPOINT='http://127.0.0.1:4318'
export OTEL_EXPORTER_OTLP_PROTOCOL='http/protobuf'
export OTEL_SERVICE_NAME=checkout
export OTEL_RESOURCE_ATTRIBUTES='service.namespace=orders,deployment.environment.name=lab,service.instance.id=one'"""

        def read(value, token="", framework="swift"):
            return workload.exported(value, service, token, False, framework, anonymous=True)

        self.assertNotIn("OTEL_EXPORTER_OTLP_HEADERS", read(block))
        for wrong in [
            block.replace("4318", "19480/api/otlp"),
            block + "\nexport OTEL_EXPORTER_OTLP_HEADERS=anything",
            block.replace("orders", "extra"),
        ]:
            with self.assertRaises(ValueError):
                read(wrong)
        with self.assertRaises(ValueError):
            read(block, "example")
        with self.assertRaises(ValueError):
            read(block, framework="java")

    def test_full_matrix_has_architecture_specific_downloads(self):
        for job in plan.jobs("full"):
            group = job["group"]
            arch = job["arch"]
            for target in ("build", group):
                for name, digest in assets.expected(arch, target).items():
                    pin = assets.pin(name, arch)
                    self.assertTrue(pin["url"].startswith("https://"))
                    self.assertRegex(digest, r"^[a-f0-9]{128}$" if "sha512" in pin else r"^[a-f0-9]{64}$")
            if arch == "amd64":
                self.assertNotIn(group, {"logs", "relay", "cpp", "rust", "ruby", "swift", "elixir"})

    def test_native_executables_are_bound_to_the_archived_artifacts(self):
        for name in (
            "greptime",
            "contrib",
            "jre",
            "nginx",
            "fluent-bit",
            "fluentd",
            "pwsh",
            "logstash",
            "vector",
        ):
            for arch, item in assets.LOCK[name].items():
                with self.subTest(name=name, arch=arch):
                    self.assertRegex(item["executableSha256"], r"^[a-f0-9]{64}$")
                    self.assertNotEqual(item["executableSha256"], item.get("sha256"))
                    other = "amd64" if arch == "arm64" else "arm64"
                    if other in assets.LOCK[name]:
                        self.assertNotEqual(
                            item["executableSha256"], assets.pin(name, other)["executableSha256"]
                        )

    def test_missing_architecture_transport_or_restart_is_not_inherited(self):
        results = {
            ("arm64", "file"): "passed",
            ("amd64", "permission"): "passed",
            ("arm64", "contrib-http"): "passed",
        }
        self.assertFalse(any(r["state"] == "passed" for r in plan.coverage(results)))
        results["arm64", "permission"] = "passed"
        results["arm64", "contrib-grpc"] = "passed"
        passed = [r for r in plan.coverage(results) if r["state"] == "passed"]
        self.assertEqual({"hertzbeat_file_logs", "opentelemetry_collector"}, {r["recipe"] for r in passed})
        self.assertEqual({("arm64", "vm")}, {(r["arch"], r["deployment"]) for r in passed})
        self.assertEqual(len(passed), 4)

    def test_all_signals_share_neither_release_status_nor_transport_evidence(self):
        result = {
            (cpu, key): "passed"
            for cpu in plan.RUNNERS
            for cases in plan.groups(cpu).values()
            for key in cases
        }
        rows = list(plan.coverage(result))
        self.assertEqual(len(rows), len(plan.PATHS) * 3 * 3 * 2)
        self.assertEqual(
            len(rows), len({(r["recipe"], r["path"], r["signal"], r["deployment"], r["arch"]) for r in rows})
        )
        self.assertFalse(
            any(r["state"] == "passed" and (r["deployment"] != "vm" or "preview" in r["recipe"]) for r in rows)
        )

        def route(recipe, cpu, signal):
            return next(
                r["state"]
                for r in rows
                if (r["recipe"], r["arch"], r["signal"], r["deployment"]) == (recipe, cpu, signal, "vm")
            )

        self.assertEqual(route("nginx", "amd64", "logs"), "unsupported-deployment")
        self.assertEqual(route("go_go_generic_sdk", "amd64", "logs"), "preview-only")
        self.assertEqual(route("elixir_sdk", "arm64", "logs"), "unsupported-signal")
        self.assertEqual(route("generic_generic_sdk_preview", "arm64", "logs"), "preview-generic")
        self.assertEqual(route("go_ebpf_preview", "arm64", "traces"), "preview-kernel")


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name)
        self.tags = ["hb-12345678-001", "hb-12345678-002"]

    def test_six_significant_digits_do_not_replace_raw_metric_values_or_units(self):
        points = [[100, "0.195248"], [1100, "1.708668"], [2100, "1200000"]]
        cells = [
            {"at": 2100, "raw": "1200000", "text": "1.2E6 ms"},
            {"at": 1100, "raw": "1.708668", "text": "1.70867 ms"},
            {"at": 100, "raw": "0.195248", "text": "0.195248 ms"},
        ]
        operations.check_metric_cells(points, cells)
        for change in [
            {"raw": "1.708667"},
            {"at": 100},
            {"text": "1.70866 ms"},
            {"text": "1.70867 s"},
            {"text": "1.70867"},
        ]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                operations.check_metric_cells(points, [cells[0], {**cells[1], **change}, cells[2]])
        with self.assertRaises(ValueError):
            operations.check_metric_cells(points, cells[1:])

    def test_service_processes_must_match_the_greptime_and_bundled_jre_executables(self):
        identity = {k: "test" for k in ("sha", "source", "required", "runner", "machine")}
        identity["arch"] = "arm64"
        build = {**identity, "index": "app"}
        service = {
            "greptime": versions.GREPTIME,
            "index": build["index"],
            "greptimeSHA256": assets.pin("greptime", "arm64")["executableSha256"],
            "managerJavaSHA256": assets.pin("jre", "arm64")["executableSha256"],
        }
        save(self.base / "source.json", identity)
        save(self.base / "downloads.json", assets.expected("arm64", "critical"))
        save(self.base / "inventory.json", plan.browser_cases())
        with patch.object(proof, "catalog_gaps", return_value=[]):
            save(self.base / "services.json", service)
            proof.check_installation(self.base, build, "critical")
            for key in ("greptimeSHA256", "managerJavaSHA256"):
                save(self.base / "services.json", {**service, key: "f" * 64})
                with self.subTest(field=key), self.assertRaises(ValueError):
                    proof.check_installation(self.base, build, "critical")

    def test_contrib_rejects_plausible_but_unverified_process_digests(self):
        tag = self.tags[0]
        route = next(r for r in plan.ROUTES if r.source == "opentelemetry_collector")
        save(self.base / f"{tag}-send-http.json", {"wire": "http"})

        def verify(digest):
            proc = {"pid": 8, "exe": "otelcol-contrib", "hasRelayToken": True, "sha256": digest}
            save(self.base / f"{tag}-contrib.json", proc)
            proof.validate_client(self.base, tag, "contrib-http", "arm64", route, set())

        pin = assets.pin("contrib", "arm64")
        verify(pin["executableSha256"])
        for wrong in ("0" * 64, pin["sha256"], assets.pin("contrib", "amd64")["executableSha256"]):
            with self.subTest(digest=wrong), self.assertRaises(ValueError):
                verify(wrong)

    def test_recorded_versions_must_match_the_actual_guide_and_architecture(self):
        dotnet = {"agent": "1.20.0", "runtime": "Microsoft.AspNetCore.App 10.0.16"}
        proof.check_versions("dotnet", "arm64", "http", dotnet)
        for framework, changed in [
            ("dotnet", {**dotnet, "agent": "0.0.1"}),
            ("go", {"runtime": "go version go1.27.5 linux/amd64", "modules": []}),
            ("swift", {"runtime": "Swift version 6.4.3", "sdk": "2.0.0"}),
            ("java", {"runtime": 'openjdk version "25.0.5.1"', "agent": "2.34.0", "agentSHA256": "0" * 64}),
            ("django", {"runtime": "Python 3.12.3", "opentelemetry-distro": "1.0.0"}),
        ]:
            with self.subTest(framework=framework), self.assertRaises(ValueError):
                proof.check_versions(framework, "arm64", "http", changed)

    def test_order_scope_only_adds_the_log_uid_to_the_original_record(self):
        batch = {"records": [{"spanId": "ab", "traceId": "def", "logId": "ghi"}], "go": 12}
        original = {"records": [{"spanId": "ab", "traceId": "def"}], "go": 12}
        operations.check_order_source(batch, original)
        for field in ("spanId", "traceId"):
            with self.subTest(field=field), self.assertRaises(ValueError):
                modified = deepcopy(original)
                modified["records"][0][field] = "other"
                operations.check_order_source(batch, modified)

    def test_nginx_needs_the_exact_post_start_access_line_once(self):
        tag = self.tags[0]
        route = next(r for r in plan.ROUTES if r.source == "nginx")
        before = f'client "GET /{tag}-before HTTP/1.1" 204 0'
        access = f'client "GET /{tag}-access HTTP/1.1" 204 0'
        process = {"pid": 11, "exe": "nginx", "sha256": assets.pin("nginx", "arm64")["executableSha256"]}
        save(self.base / f"{tag}-nginx.json", process)
        save(self.base / f"{tag}-requests.json", {"before": before, "access": access})

        def verify(*lines):
            rows = [{"body": line} for line in lines]
            save(self.base / f"{tag}-received-logs-sql.json", {"rows": rows})
            proof.validate_client(self.base, tag, "nginx", "arm64", route, set())

        verify(access)
        for bad in ((), (before,), (access, access), (access, tag + "-error"), (access + " other",)):
            with self.subTest(lines=bad), self.assertRaisesRegex(ValueError, "NGINX access"):
                verify(*bad)
        save(self.base / f"{tag}-nginx.json", {**process, "exe": "other"})
        with self.assertRaisesRegex(ValueError, "client executable"):
            verify(access)

    def test_order_proof_rejects_unrelated_or_incorrect_measurements(self):
        tag = self.tags[0]
        trace_id = "3" * 32
        save(self.base / f"{tag}-traces-explore.json", {"sample": {"traceId": trace_id}})
        matches = [("traces", tag), ("metrics", tag)]
        java = {
            "runtime": 'openjdk version "25.0.5.1"',
            "agent": "2.34.0",
            "agentSHA256": assets.pin("java-agent", "arm64")["sha256"],
        }
        node = {
            "runtime": "v22.24.0",
            "express": "5.3.0",
            "@opentelemetry/api": "1.10.0",
            "@opentelemetry/auto-instrumentations-node": "0.84.1",
        }
        python = {
            "runtime": "Python 3.12.3",
            "opentelemetry-distro": "0.64b0",
            "opentelemetry-exporter-otlp": "1.43.0",
            "opentelemetry-instrumentation-logging": "0.64b0",
        }
        clients = {
            "java": java,
            "spring": java,
            "node": node,
            "express": node,
            "dotnet": {"agent": "1.20.0", "runtime": "Microsoft.AspNetCore.App 10.0.16"},
            "django": {**python, "django": "5.2.20"},
            "flask": {**python, "flask": "3.1.3"},
            "go": {
                "value": 303,
                "runtime": f"go version go{GO} linux/arm64",
                "modules": [
                    "go.opentelemetry.io/otel" + path + "@v1.48.0"
                    for path in ("", "/sdk", "/sdk/metric", "/sdk/log")
                ]
                + ["go.opentelemetry.io/contrib/exporters/autoexport@v0.73.0"],
            },
        }
        for framework, versions_seen in clients.items():
            case = framework + "-grpc"
            route = next(r for r in plan.ROUTES if case in r.cases)
            client = {
                "arch": "arm64",
                "tag": tag,
                "framework": framework,
                "protocol": "grpc",
                "traceId": trace_id,
                "versions": versions_seen,
            }
            save(self.base / f"{tag}-runtime.json", client)
            if route.source == "go":
                metric, value = "hb_order_response_size", 303
            elif route.source == "python":
                metric, value = "http_server_duration_milliseconds_count", 1
            else:
                metric, value = "http_server_request_duration_seconds_count", 1

            def verify(name, measured, case=case, route=route):
                sample = {"metric": name, "value": measured}
                save(self.base / f"{tag}-metrics-explore.json", {"sample": sample})
                proof.validate_client(self.base, tag, case, "arm64", route, matches)

            verify(metric, value)
            for bad_name, bad_value in (
                (metric.replace("server", "client") if "server" in metric else "process_cpu_time", value),
                (metric, value + 1),
                (metric, True),
            ):
                with (
                    self.subTest(framework=framework, name=bad_name, value=bad_value),
                    self.assertRaisesRegex(ValueError, "Wrong order metric"),
                ):
                    verify(bad_name, bad_value)

    def test_wrong_go_or_otel_pin_fails_closed(self):
        pins = dict(versions.REQUIRED)
        for key in ("go", "core", "contrib"):
            with self.assertRaises(ValueError):
                policy({"required": pins, "source": {**pins, key: "0.0.0"}})
        lines = ["runtime: go" + GO, "\tbuild\tGOOS=linux", "\tbuild\tGOARCH=amd64", "\tbuild\tCGO_ENABLED=0"]
        lines.extend(f"\tdep\t{name}\tv{v}" for name, v in DEPS.items())
        self.assertEqual(len(modules("\n".join(lines), "amd64")), len(DEPS))
        for modified in (
            lines[:-1],
            [*lines, "\t=>\t/tmp/unverified"],
            [s.replace("amd64", "arm64") for s in lines],
        ):
            with self.assertRaises(ValueError):
                modules("\n".join(modified), "amd64")

    def test_binary_stamp_fails_for_a_modified_or_unidentified_tree(self):
        stamp = "\tbuild\tvcs=git\n\tbuild\tvcs.modified=false\n\tbuild\tvcs.revision=" + "d" * 40
        self.assertEqual("d" * 40, versions.revision(stamp))
        for bad in ("", stamp.replace("false", "true"), stamp[:-1], stamp + "\n" + stamp):
            with self.assertRaises(ValueError):
                versions.revision(bad)

    def test_wrong_executable_and_relabelled_runner(self):
        cpu = next(k for k, v in versions.TARGETS.items() if v[0] != versions.os.uname().machine)
        with self.assertRaises(ValueError):
            elf(Path("/proc/self/exe"), cpu)
        with self.assertRaises(ValueError):
            versions.native(cpu)

    def test_hybrid_must_have_one_actual_parent_and_four_equal_digests(self):
        path, stop = self.base / "1", self.base / "2"
        row = {"go": 21, "java": 11, "ppid": 11, "native_arch": "arm64", "hashes": ["a"] * 4, "sha256": "a"}
        save(stop, {"stopped": True})

        def read(value):
            save(path, value)
            return proof.validate_process([path, stop], "arm64", {"fresh": {"sha256": "a"}})

        self.assertEqual(read(row), [(11, 21)])
        for wrong in ({"native_arch": "amd64"}, {"hashes": ["a"] * 3 + ["b"]}, {"ppid": 13}, {"sha256": "b"}):
            with self.assertRaises(ValueError):
                read({**row, **wrong})

    def test_managed_restart_must_match_registration_pid_and_availability(self):
        tag = "hb-check"
        first = {"id": 8, "pid": 201, "schema": 3, "gateway": "DISABLED"}
        stopped = {"id": 8, "status": 1, "runtimeStatus": None, "dispatchMonitorNum": 0}
        saved = {
            "collectorId": "edge-hb-check",
            "state": "unavailable",
            "capabilities": [],
            "otlpHttpEndpoint": None,
            "otlpGrpcEndpoint": None,
        }
        facts = {
            "collector": {"first": first, "next": {**first, "pid": 301}, "stopped": stopped},
            "intake": {"available": ["server-direct"], "saved": saved},
        }
        pairs = [(200, 201), (300, 301)]
        operations.collector(tag, facts.__getitem__, pairs)
        for key, changed in [
            ("first", {"pid": 301}),
            ("next", {"id": 9}),
            ("first", {"schema": 2}),
            ("stopped", {"dispatchMonitorNum": 1}),
            ("stopped", {"runtimeStatus": first}),
        ]:
            bad = deepcopy(facts)
            bad["collector"][key].update(changed)
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                operations.collector(tag, bad.__getitem__, pairs)
        facts["intake"]["available"].append("collector:edge-hb-check")
        with self.assertRaises(ValueError):
            operations.collector(tag, facts.__getitem__, pairs)

    def test_rejection_requires_both_wires_a_refusal_and_empty_storage(self):
        service = {"name": self.tags[0]}
        context = {"service": service, "startedAt": 100}
        signals = {s: {"status": "waiting"} for s in proof.ALL_SIGNALS}
        facts = {"revoked": {"upstreamRefused": True, "context": context, "signals": signals}}
        for signal in signals:
            facts[f"revoked-{signal}-sql"] = {
                "rows": [],
                "empty": True,
                "range": {"start": 100, "end": 9000},
                "sample": {"signal": signal},
                "service": service,
                "sql": f"SELECT timestamp FROM samples WHERE service_name='{service['name']}'",
            }
        for wire, port in (("http", 4318), ("grpc", 4317)):
            facts["send-rejected_" + wire] = {
                "wire": wire,
                "time": 600,
                "endpoint": f"127.0.0.1:{port}",
                "sent": [{"signal": s, "sha256": "a" * 64} for s in signals],
            }
        proof.check_negative("revoked", service, facts.__getitem__)
        for key, field, value in [
            ("send-rejected_grpc", "time", 99),
            ("send-rejected_http", "wire", "grpc"),
            ("revoked-logs-sql", "rows", [{"body": "accepted"}]),
            ("revoked-traces-sql", "service", {"name": self.tags[1]}),
            ("revoked", "upstreamRefused", False),
        ]:
            data = deepcopy(facts)
            data[key][field] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                proof.check_negative("revoked", service, data.__getitem__)

    def test_reject_stale_prometheus_values_and_scrape_health_false_positives(self):
        facts = {}
        for phase, state in (("empty", 1), ("unreachable", 0)):
            facts[phase] = {
                "rows": [{"table_name": "up", "greptime_value": state}],
                "signals": {"metrics": {"status": "waiting"}},
            }
        requests = [{"path": "/metrics"}, {"path": "/metrics"}]
        for phase, value in (("business", 31), ("restarted", 73)):
            requests.append({"path": "/metrics", "value": value})
            facts[phase + "-metrics-sql"] = {"sample": {"metric": self.tags[0], "value": value}}
        facts["scrapes"] = {"metric": self.tags[0], "requests": requests}
        proof.check_scrapes(facts.__getitem__)
        for invalid in ("stale", "false-receipt", "wrong-status"):
            data = deepcopy(facts)
            if invalid == "stale":
                data["restarted-metrics-sql"]["sample"]["value"] = 31
            elif invalid == "false-receipt":
                data["empty"]["signals"]["metrics"]["status"] = "received"
            else:
                data["unreachable"]["rows"][0]["greptime_value"] = 1
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                proof.check_scrapes(data.__getitem__)

    def test_replay_and_late_records_do_not_satisfy_file_recovery(self):
        tag = self.tags[0]
        service = {"name": tag, "environment": "test", "namespace": "orders", "serviceInstanceId": "vm"}
        attrs = {
            "service.namespace": "orders",
            "deployment.environment.name": "test",
            "service.instance.id": "vm",
            "hertzbeat.workspace_id": "default",
        }
        rows = [
            {
                "body": tag + "-" + stage,
                "timestamp": ms * 1_000_000,
                "service_name": tag,
                "resource_attributes": attrs,
            }
            for stage, ms in (("initial", 210), ("offline", 420), ("resumed", 630))
        ]
        sql = f"SELECT body FROM samples WHERE service_name='{tag}'"
        facts = {
            "idle-logs-sql": {
                "rows": [],
                "sql": sql,
                "range": {"start": 100, "end": 190},
                "empty": True,
                "sample": {"signal": "logs"},
                "service": service,
            },
            "received-receipt": {"context": {"startedAt": 100}, "detectedAt": 300},
            "resumed-receipt": {"detectedAt": 500},
            "file-positions": {"sql": sql, "range": {"start": 100, "end": 700}, "rows": rows},
        }
        proof.check_file("file", tag, service, facts.__getitem__)
        for wrong in [rows[:2], rows + [rows[0]], [*rows[:2], dict(rows[-1], timestamp=701_000_000)]]:
            facts["file-positions"]["rows"] = wrong
            with self.assertRaises(ValueError):
                proof.check_file("file", tag, service, facts.__getitem__)

    def test_removed_routes_require_signed_in_and_direct_navigation(self):
        tag = "hb-4d2213ef-449"

        def visit(url, dest=None):
            return {"url": url, "status": 200, "destination": dest or url}

        visits = [visit(url) for url in operations.CURRENT | operations.REMOVED]
        visits += [
            visit(url, f"/explore?signal={signal}&serviceName={tag}")
            for url, signal in operations.bookmarks(tag).items()
        ]
        visits.append(visit("/alert/notice?tab=rules", "/settings/notifications/rules"))
        visits += [dict(visit(url), status=401, missingInApp=True) for url in operations.RETIRED]
        self.assertEqual(len(visits), 15)
        operations.navigation(tag, lambda _: visits)
        for field, value in [
            ("status", 200),
            ("missingInApp", False),
            ("url", "/unknown"),
            ("destination", "/observability/integration"),
        ]:
            invalid = deepcopy(visits)
            invalid[-1][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                operations.navigation(tag, lambda _, rows=invalid: rows)
        with self.assertRaises(ValueError):
            operations.navigation("wrong-service", lambda _: visits)

    def test_incomplete_operation_proof_is_never_a_pass(self):
        tag = self.tags[0]
        path = self.base / f"facts/{tag}-session.json"
        session = {
            "returnPath": "/settings/system?from=" + tag,
            "authenticated": False,
            "denied": 401,
            "path": "/passport/login",
        }
        save(path, session)

        def verify():
            proof.validate_round(self.base, "session-roundtrip", tag, "arm64", {})

        with self.assertRaises(FileNotFoundError):
            verify()
        (self.base / "screens").mkdir()
        (self.base / f"screens/{tag}-unlocked.png").write_bytes(b"png")
        verify()
        for field, wrong in (("denied", 200), ("authenticated", True), ("returnPath", "/settings/system")):
            save(path, {**session, field: wrong})
            with self.assertRaises(ValueError):
                verify()

    def test_reject_retry_skip_missing_round_and_unasserted_action(self):
        cases = {"test": ["directory-390"]}
        save(
            self.base / "summary.json",
            {"arch": "arm64", "passed": True, "invalid": [], "expected": 2, "finished": 2},
        )
        rows = []
        for index, tag in enumerate(self.tags, 1):
            row = {"caseId": "directory-390", "round": index}
            save(self.base / f"facts/{tag}.json", {"tag": tag, **row})
            save(self.base / f"facts/{tag}-sources.json", {"count": 1})
            (self.base / "screens").mkdir(exist_ok=True)
            (self.base / f"screens/{tag}-directory.png").touch()
            rows.append({**row, "result": "passed", "actions": [{"passed": True, "checks": 1}], "retry": 0})

        def run(items):
            save(self.base / "results.json", items)
            with patch.object(proof, "groups", return_value=cases):
                return proof.score(self.base, "arm64", "test", {})["directory-390"]

        self.assertEqual(run(rows), "passed")
        self.assertNotEqual(run(rows[:1]), "passed")
        for wrong in ({"result": "skipped"}, {"retry": 1}, {"actions": [{"checks": 0, "passed": True}]}):
            items = deepcopy(rows)
            items[-1].update(wrong)
            self.assertNotEqual(run(items), "passed")
        with self.assertRaises(ValueError):
            run(rows + rows)

    def test_alert_group_and_single_alert_follow_the_same_trigger(self):
        # The group's ID and the single alert's ID come from different tables.
        fired = {"id": 30, "singleId": 42, "activeAt": 1_000_000, "status": "firing"}
        snapshot = {
            "alertId": 42,
            "window": {"start": 100_000, "anchor": 1_000_000, "end": 1_900_000},
        }
        outcome = {"acknowledged": 30, "resolved": 30}
        operations.alert_trigger(fired, snapshot, outcome)
        for changes in [
            {"alertId": 30},
            {"window": {"start": 110_109, "anchor": 1_010_109, "end": 1_910_109}},
            {"window": {"start": 100_000, "anchor": 1_000_000, "end": 1_900_001}},
        ]:
            with self.assertRaises(ValueError):
                operations.alert_trigger(fired, {**snapshot, **changes}, outcome)
        for key in outcome:
            with self.assertRaises(ValueError):
                operations.alert_trigger(fired, snapshot, {**outcome, key: 42})

    def test_status_filter_keeps_its_exact_span_across_reload_and_resubmission(self):
        sample = {"checkout": "shop", "namespace": "orders", "primary": "prod", "start": 100, "end": 900}
        orders = [
            {"traceId": str(i), "spanId": "s" + str(i), "httpStatus": 503 if i == 1 else 200} for i in range(5)
        ]
        original = {
            "query": {"serviceName": "shop", "serviceNamespace": "orders", "environment": "prod"},
            "window": {"start": 100, "end": 900},
            "rows": orders,
        }
        filtered = deepcopy(original)
        filtered["query"]["attributeFilter"] = "hertzbeat.http.status_code=503"
        filtered["rows"] = filtered["rows"][1:2]
        facts = {
            "http-applied": {"initial": filtered, "reload": deepcopy(filtered)},
            "http-restored": deepcopy(original),
        }
        operations.trace_filter(sample, orders, facts.__getitem__)
        for change in ("scope", "window", "id", "incomplete", "stale"):
            bad = deepcopy(facts)
            reload = bad["http-applied"]["reload"]
            if change == "scope":
                reload["query"]["environment"] = "test"
            elif change == "window":
                reload["window"]["end"] += 1
            elif change == "id":
                reload["rows"][0]["spanId"] = "unrelated"
            elif change == "incomplete":
                bad["http-restored"]["rows"].pop()
            else:
                bad["http-restored"]["query"]["attributeFilter"] = "hertzbeat.http.status_code=503"
            with self.assertRaises(ValueError):
                operations.trace_filter(sample, orders, bad.__getitem__)

    def test_pager_must_fit_the_phone_screen(self):
        box = {"width": 141, "height": 32, "x": 16, "y": 730}
        page = {
            "viewport": {"width": 390, "height": 844},
            **dict.fromkeys(("size", "current", "total", "previous", "next"), box),
        }
        operations.pager_viewport(page)
        for name, bad in (
            ("previous", {"x": -22}),
            ("next", {"x": 260}),
            ("current", {"height": 88}),
            ("size", {"y": 860}),
            ("total", {"width": 0}),
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                operations.pager_viewport({**page, name: {**box, **bad}})

    def test_topology_pagination_keeps_the_same_scope_callers_and_spans(self):
        orders = [
            {"caller": f"cart-checkout-{i:02d}", "traceId": f"{i:032x}", "spanId": f"{i:016x}"}
            for i in range(1, 27)
        ]
        calls = {
            "checkout": "checkout",
            "namespace": "shop",
            "primary": "prod",
            "start": 1000,
            "end": 2000,
            "records": orders,
        }
        scope = {"namespace": "shop", "environment": "prod"}
        facts = {}
        for name, index, n in (("first", 0, 25), ("last", 1, 25), ("larger", 0, 50), ("reload", 0, 50)):
            params = {
                "depth": "1",
                "sourceKind": "all",
                "environment": "prod",
                "start": "1000",
                "end": "2000",
                "pageIndex": str(index),
                "pageSize": str(n),
            }
            page = orders[index * n : (index + 1) * n]
            graph = {
                "partial": n == 25,
                "edgePage": {
                    "pageIndex": index,
                    "pageSize": n,
                    "totalElements": 26,
                    "hasNext": name == "first",
                },
                "nodes": [{"id": "server", "entityName": "checkout", **scope}]
                + [{"id": row["caller"], "entityName": row["caller"], **scope} for row in page],
                "edges": [
                    {
                        "sourceNodeId": row["caller"],
                        "targetNodeId": "server",
                        "relationSource": "otlp-trace-call",
                        "sampleTraceId": row["traceId"],
                        "sampleSpanId": row["spanId"],
                        "redMetrics": {"requestCount": 1, "errorCount": 0},
                    }
                    for row in page
                ],
            }
            facts["edges-" + name] = {"url": params.copy(), "request": params.copy(), "graph": graph}
        operations.edge_pages(calls, facts.__getitem__)
        for change in ("repeat", "caller", "environment", "url", "request", "span", "count", "reload"):
            bad = deepcopy(facts)
            item = bad["edges-last"]
            if change == "repeat":
                item["graph"]["nodes"][1] = bad["edges-first"]["graph"]["nodes"][1]
                item["graph"]["edges"][0] = bad["edges-first"]["graph"]["edges"][0]
            elif change == "caller":
                item["graph"]["nodes"][1]["entityName"] = "another-service"
            elif change == "environment":
                item["graph"]["nodes"][0]["environment"] = "test"
            elif change in ("url", "request"):
                item[change]["start"] = "800"
            elif change == "span":
                item["graph"]["edges"][0]["sampleSpanId"] = "another-span"
            elif change == "count":
                item["graph"]["edgePage"]["totalElements"] = 27
            else:
                bad["edges-reload"]["graph"]["edges"].pop()
            with self.subTest(change=change), self.assertRaises(ValueError):
                operations.edge_pages(calls, bad.__getitem__)

    def test_an_old_explore_replace_must_not_undo_the_return_to_services(self):
        record = {
            "observed": "/observability/services?start=1000&end=2000&environment=prod",
            "landed": "/observability/services?environment=prod&end=2000&start=1000",
            "transitions": ["/explore", "/observability/services"],
        }
        operations.service_return(record)
        for failure in [
            {"landed": record["observed"].replace("prod", "test")},
            {"landed": record["observed"].replace("/observability/services", "/explore")},
            {"transitions": record["transitions"] + ["/explore"]},
            {"transitions": []},
        ]:
            with self.assertRaisesRegex(ValueError, "Lost service scope"):
                operations.service_return({**record, **failure})

    def test_missing_signals_and_distinct_commits_cannot_satisfy_the_gate(self):
        tag = self.tags[0]
        save(
            self.base / f"facts/{tag}-guide.json",
            {
                "intakeProfileId": "server-direct",
                "recipe": "opentelemetry_collector",
                "platform": "linux_arm64",
                "service": {"name": tag},
                "hashes": {"example": "f" * 64},
            },
        )
        (self.base / "screens").mkdir()
        (self.base / f"screens/{tag}-guide.png").write_bytes(b"png")
        with self.assertRaisesRegex(ValueError, "signal levels"):
            proof.validate_round(self.base, "contrib-http", tag, "arm64", {})
        path = self.base / f"facts/{tag}-guide.json"
        original = proof.load(path)
        save(path, {**original, "signals": dict.fromkeys(proof.ALL_SIGNALS, "supported")})
        with self.assertRaisesRegex(ValueError, "Missing promised signal"):
            proof.validate_round(self.base, "contrib-http", tag, "arm64", {})
        for cpu in plan.RUNNERS:
            folder = self.base / f"telemetry-{cpu}-critical"
            save(folder / "result.json", {"sha": "first", "arch": cpu, "group": "critical", "passed": True})
            save(folder / "build.json", {"sha": "other", "arch": cpu})
        with self.assertRaises(ValueError):
            proof.aggregate(self.base, self.base, "critical", "first")
        matrix = json.loads((self.base / "matrix.json").read_text())
        self.assertFalse(matrix["passed"])
        self.assertTrue(all(r["state"] != "passed" for r in matrix["coverage"]))

    def test_same_claimed_lock_on_an_older_branch_still_fails(self):
        version = {**versions.REQUIRED, "go": "1.26.12"}
        with self.assertRaisesRegex(ValueError, "lock"):
            policy({"source": version, "required": version})

    def test_different_archive_invalidates_the_shard_even_with_a_green_result(self):
        revision = "e" * 40
        for arch in plan.RUNNERS:
            report = self.base / f"telemetry-{arch}-critical"
            save(report / "source.json", {"sha": revision, "arch": arch})
            save(
                report / "result.json",
                {
                    "arch": arch,
                    "group": "critical",
                    "passed": True,
                    "sha": revision,
                    "cases": {name: "passed" for name in plan.groups(arch)["critical"]},
                },
            )
            save(self.base / f"telemetry-build-{arch}/build.json", {"inputs": {"runtime": "first"}})
            save(report / "build.json", {"inputs": {"runtime": "second"}})
        with (
            patch.object(proof, "score", side_effect=AssertionError("wrong input was scored")),
            self.assertRaises(ValueError),
        ):
            proof.aggregate(self.base, self.base, "critical", revision)
        matrix = proof.load(self.base / "matrix.json")
        self.assertEqual({value for job in matrix["jobs"] for value in job["cases"].values()}, {"unverified"})
        self.assertEqual(len(matrix["coverage"]) + 1, len((self.base / "matrix.csv").read_text().splitlines()))

    def test_version_blocked_and_unexecuted_remain_distinct(self):
        revision = "c" * 40
        folder = self.base / "telemetry-arm64-critical"
        ident = {"arch": "arm64", "sha": revision}
        save(folder / "result.json", {**ident, "group": "critical", "passed": False})
        save(folder / "source.json", {**ident, "source": {"go": "0.0.0"}, "required": versions.REQUIRED})
        with self.assertRaises(ValueError):
            proof.aggregate(self.base, self.base, "critical", revision)
        matrix = proof.load(self.base / "matrix.json")
        states = {job["arch"]: set(job["cases"].values()) for job in matrix["jobs"]}
        self.assertEqual(states, {"arm64": {"blocked-version"}, "amd64": {"missing"}})
        self.assertFalse(any(row["state"] == "passed" for row in matrix["coverage"]))

    def test_receipt_sql_and_explore_must_identify_the_same_sample(self):
        service = {
            "name": "checkout",
            "namespace": "orders",
            "environment": "test",
            "serviceInstanceId": "node-1",
        }
        guide = {
            "service": service,
            "intakeProfileId": "server-direct",
            "recipe": "hertzbeat_prometheus",
            "platform": "linux_amd64",
        }
        context = {
            "service": service,
            "recipeId": guide["recipe"],
            "environment": "vm",
            "platform": guide["platform"],
            "intakeProfileId": "server-direct",
            "startedAt": 1000,
            "windowEndAt": 121000,
        }
        receipt = {
            "detectedAt": 2000,
            "context": context,
            "signals": {"metrics": {"status": "received", "lastReceivedAt": 1500}},
        }
        scope = (
            "serviceName=checkout&serviceNamespace=orders&environment=test&instance=node-1&start=1000&end=2000"
        )
        common = {
            "sample": {"signal": "metrics", "metric": "requests", "value": 37},
            "range": {"start": 1000, "end": 2000},
            "service": service,
        }
        explore = {
            **common,
            "status": 200,
            "sha256": "1" * 64,
            "href": "/explore?signal=metrics&intakeProfileId=server-direct&" + scope,
            "query": "/api/ingestion/otlp/metrics/console?query=requests&" + scope,
        }
        row = {
            "service_name": "checkout",
            "service_namespace": "orders",
            "deployment_environment_name": "test",
            "service_instance_id": "node-1",
            "hertzbeat_workspace_id": "default",
            "greptime_timestamp": 1500,
            "greptime_value": 37,
        }
        sql = {
            **common,
            "empty": False,
            "latest": 1500,
            "rows": [row],
            "sql": "SELECT * FROM \"requests\" WHERE service_name='checkout'",
        }
        file = self.base / "facts/one-metrics-explore.json"
        (self.base / "screens").mkdir()
        (self.base / "screens/one-metrics.png").write_bytes(b"png")

        def check(browser=explore, stored=sql, report=receipt):
            save(file, browser)
            save(self.base / "facts/one-metrics-sql.json", stored)
            save(self.base / "facts/one-receipt.json", report)
            return proof.validate_readback(self.base, file, guide)

        self.assertEqual(("metrics", "one"), check())
        with self.assertRaises(ValueError):
            check(browser={**explore, "href": explore["href"].replace("server-direct", "external-none")})
        with self.assertRaises(ValueError):
            check(report={**receipt, "context": {**context, "intakeProfileId": "external-none"}})
        for key, wrong in {
            "greptime_value": 38,
            "greptime_timestamp": 1501,
            "service_instance_id": "node-2",
            "deployment_environment_name": "prod",
            "service_namespace": "billing",
            "hertzbeat_workspace_id": "other",
            "service_name": "another",
        }.items():
            with self.subTest(field=key), self.assertRaises(ValueError):
                check(stored={**sql, "rows": [{**row, key: wrong}]})
        for original, replacement in (
            ("orders", "other"),
            ("end=2000", "end=2001"),
            ("requests", "another"),
            ("/console", "/unrelated"),
            ("environment=test", "environment=test&environment=prod"),
        ):
            with self.subTest(replacement=replacement), self.assertRaises(ValueError):
                check(browser={**explore, "query": explore["query"].replace(original, replacement)})
        with self.assertRaises(ValueError):
            check(report={**receipt, "signals": {"metrics": {"status": "waiting"}}})
        with self.assertRaises(ValueError):
            check(report={**receipt, "detectedAt": 1600})
        save(self.base / "facts/one-refreshed-metrics-receipt.json", receipt)
        save(self.base / "facts/one-refreshed-metrics-sql.json", sql)
        self.assertEqual(
            ("metrics", "one"),
            check(
                stored={**sql, "range": {"start": 1000, "end": 1600}}, report={**receipt, "detectedAt": 1600}
            ),
        )

    def test_only_typed_diagnostics_escape_private_logs(self):
        path = self.base / "manager/private.log"
        path.parent.mkdir()
        path.write_text("authorization: Bearer private\nClassNotFoundException: private details")
        proof.failure_report(self.base, ["run=failure"])
        self.assertEqual(
            "run failure\nmanager ClassNotFoundException x 1\n", (self.base / "proof/failure.log").read_text()
        )
        with self.assertRaises(ValueError):
            proof.failure_report(self.base, ["run=Bearer private"])

    def test_do_not_export_secrets_or_raw_logs(self):
        path = self.base / "browser"
        path.mkdir()
        (path / "private.log").write_text("private")
        save(path / "results.json", {"unsafe": "Bearer hidden"})
        with self.assertRaises(ValueError):
            proof.export(path, self.base / "safe", self.base)
        self.assertFalse(list((self.base / "safe").rglob("*")))

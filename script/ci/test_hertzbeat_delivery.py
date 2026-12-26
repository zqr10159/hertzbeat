#!/usr/bin/env python3

# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements.  See the NOTICE file distributed with
# this work for additional information regarding copyright ownership.
# The ASF licenses this file to You under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with
# the License.  You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import json
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().with_name("hertzbeat-delivery.sh")
EVENT = {
    "HB_SERVICE_NAME": "checkout",
    "HB_SERVICE_NAMESPACE": "shop",
    "HB_ENVIRONMENT": "prod",
    "HB_VERSION": "2.1.0",
    "HB_REPOSITORY_URL": "https://git.example.org/group/team/checkout",
    "HB_COMMIT_SHA": "AB12" * 10,
    "HB_SOURCE": "/ci/main/checkout",
    "HB_ATTEMPT": "run-42",
    "HB_STATUS": "SUCCESS",
    "HB_PIPELINE_ID": "checkout-prod",
    "HB_TIME_MS": "1735689660000",
}


class DeliveryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.file = self.root / "event.json"
        # Never expose the host curl, configuration, CI environment or credentials.
        self.bin = self.root / "bin"
        self.bin.mkdir()
        hasher = "sha256sum" if shutil.which("sha256sum") else "shasum"
        for name in ("bash", "jq", hasher, "head", "wc", "mktemp", "rm", "ln"):
            (self.bin / name).symlink_to(shutil.which(name))
        self.log = self.root / "calls"
        self.stub = self.bin / "curl"
        self.stub.write_text(f"#!{sys.executable}\n" + r'''
import json
import os
from pathlib import Path
import sys

args = sys.argv[1:]
def option(name):
    return args[args.index(name) + 1]

Path("calls").write_text(json.dumps({
    "args": args,
    "exported": "HERTZBEAT_TOKEN" in os.environ,
    "tls_debug": "SSLKEYLOGFILE" in os.environ,
    "header": sys.stdin.read() == "Authorization: Bearer offline.marker\n",
    "body": Path(option("--data-binary")[1:]).read_text(),
}))
print("private diagnostic", file=sys.stderr)
Path(option("--output")).write_text(os.environ["RESPONSE"])
print(os.environ.get("HTTP_STATUS", "200"), end="")
sys.exit(int(os.environ.get("EXIT_STATUS", "0")))
''')
        self.stub.chmod(0o700)

    def invoke(self, mode, env, path=None):
        result = subprocess.run(
            ["bash", "-x", str(SCRIPT), mode, str(path or self.file)],
            cwd=self.root, env={"PATH": str(self.bin), "TMPDIR": str(self.root), **env},
            capture_output=True, text=True, timeout=10,
        )
        for marker in ("offline.marker", "private diagnostic", "private response"):
            self.assertNotIn(marker, result.stdout + result.stderr)
        return result

    def prepare(self, **overrides):
        path = self.root / "prepared.json"
        result = self.invoke("prepare", {**EVENT, **overrides}, path)
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(path.read_bytes())
        path.unlink()
        return data

    def test_prepare_once_without_credentials(self):
        result = self.invoke("prepare", EVENT)
        self.assertEqual(result.returncode, 0, result.stderr)
        original = self.file.read_bytes()
        data = json.loads(original)
        self.assertEqual(data, {
            "eventId": data["eventId"], "source": "/ci/main/checkout", "time": 1735689660000,
            "serviceName": "checkout", "serviceNamespace": "shop", "environment": "prod",
            "version": "2.1.0", "status": "SUCCESS", "rollback": False,
            "repositoryUrl": EVENT["HB_REPOSITORY_URL"], "commitSha": EVENT["HB_COMMIT_SHA"].lower(),
            "pipelineId": "checkout-prod",
        })
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        self.assertNotEqual(self.invoke("prepare", dict(EVENT, HB_ATTEMPT="next")).returncode, 0)
        self.assertEqual(self.file.read_bytes(), original)
        link = self.root / "link"
        link.symlink_to(self.root / "missing")
        self.assertNotEqual(self.invoke("prepare", EVENT, link).returncode, 0)
        self.assertFalse(link.exists())
        self.assertFalse(self.log.exists())

    def test_prepare_write_failure_does_not_publish_a_partial_event(self):
        # Simulate a full volume without consuming any disk space.
        result = subprocess.run(
            ["bash", "-c", "trap '' XFSZ; ulimit -f 0; exec bash \"$@\"", "limit",
             str(SCRIPT), "prepare", str(self.file)],
            cwd=self.root, env={"PATH": str(self.bin), **EVENT},
            capture_output=True, text=True, timeout=10,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.file.exists())
        self.assertEqual(set(self.root.iterdir()), {self.bin})

    def test_required_fields(self):
        for name in EVENT.keys() - {"HB_TIME_MS", "HB_ENVIRONMENT", "HB_SERVICE_NAMESPACE"}:
            with self.subTest(name=name):
                env = {key: value for key, value in EVENT.items() if key != name}
                self.assertNotEqual(self.invoke("prepare", env).returncode, 0)
                self.assertFalse(self.file.exists())

    def test_omits_missing_dimensions_instead_of_guessing_a_scope(self):
        for keys in [{"HB_ENVIRONMENT"}, {"HB_SERVICE_NAMESPACE"}, {"HB_ENVIRONMENT", "HB_SERVICE_NAMESPACE"}]:
            env = {k: v for k, v in EVENT.items() if k not in keys}
            result = self.invoke("prepare", env)
            self.assertEqual(result.returncode, 0, result.stderr)
            body = json.loads(self.file.read_bytes())
            self.assertEqual(body.get("environment"), env.get("HB_ENVIRONMENT"))
            self.assertEqual(body.get("serviceNamespace"), env.get("HB_SERVICE_NAMESPACE"))
            self.file.unlink()

    def test_optional_fields_and_clock(self):
        result = self.invoke("prepare", {k: v for k, v in EVENT.items() if k != "HB_TIME_MS"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertLess(abs(json.loads(self.file.read_bytes())["time"] - time.time() * 1000), 10000)
        extra = {
            "runUrl": "https://ci.example.org/job/name/18/",
            "jobUrl": "https://ci.example.org/job/name",
            "deploymentUrl": "https://cd.example.org:8443/apps/shop",
            "artifact": "registry.example.org/shop@sha256:" + "a" * 64,
            "pullRequest": "12345678901234567890",
        }
        data = self.prepare(
            HB_RUN_URL=extra["runUrl"], HB_JOB_URL=extra["jobUrl"], HB_DEPLOYMENT_URL=extra["deploymentUrl"],
            HB_ARTIFACT=extra["artifact"], HB_PULL_REQUEST=extra["pullRequest"], HB_ROLLBACK="true",
            HB_COMMIT_SHA="B" * 64, HB_VERSION='版本 "A"', HERTZBEAT_TOKEN="offline.marker",
        )
        self.assertEqual({k: data[k] for k in extra}, extra)
        self.assertIs(data["rollback"], True)
        self.assertEqual(data["version"], '版本 "A"')
        self.assertEqual(data["commitSha"], "b" * 64)
        self.assertNotIn("offline.marker", json.dumps(data))

    def test_id_preserves_boundaries_and_survives_replay(self):
        def identity(**fields):
            return self.prepare(**fields)["eventId"]

        first = identity()
        self.assertTrue(0 < len(first) <= 192)
        self.assertEqual(first, identity(HB_TIME_MS="42", HB_VERSION="changed"))
        variants = [
            {"HB_ATTEMPT": "run-43"}, {"HB_ENVIRONMENT": "stage"}, {"HB_PIPELINE_ID": "other"},
            {"HB_SERVICE_NAMESPACE": "a-b", "HB_SERVICE_NAME": "c"},
            {"HB_SERVICE_NAMESPACE": "a", "HB_SERVICE_NAME": "b-c"},
            {"HB_STATUS": "STARTED"}, {"HB_STATUS": "CANCELLED"}, {"HB_STATUS": "FAILED"},
        ]
        self.assertEqual(len({first, *(identity(**fields) for fields in variants)}), len(variants) + 1)

    def test_bad_fields_leave_no_file(self):
        bad = {
            "HB_STATUS": ["OK", "success"], "HB_SERVICE_NAME": ["", " test", "x\n", "a" * 129, "\u200b"],
            "HB_VERSION": ["https://example.org/version", "//bad", "😀" * 257],
            "HB_COMMIT_SHA": ["abcdef0", "X" * 40, "a" * 41], "HB_ATTEMPT": [""],
            "HB_PIPELINE_ID": ["../other", "two words", "p//other", "a" * 129],
            "HB_ROLLBACK": ["1", "TRUE"], "HB_PULL_REQUEST": ["0", "01", "1" * 21],
            "HB_TIME_MS": ["0", "-1", "1e5", "1.5", "253402300800000"],
            "HB_REPOSITORY_URL": ["https://git.example.org/one", "https://github.com/group/sub/app",
                                  "https://git.example.org/team/app.git.git", "ssh://git.example.org/team/app"],
            "HB_SOURCE": ["/ci?user", "http://ci.example.org", "/ci/secret@job"],
            "HB_RUN_URL": ["https://ci.example.org/a%2Fb", "https://ci.example.org//job",
                           "https://ci.example.org/../job", "https://ci.example.org/job?token=offline.marker"],
            "HB_JOB_URL": ["https://user:offline.marker@ci.example.org/job"],
            "HB_DEPLOYMENT_URL": ["https://ci.example.org:65536/app", "https://ci.example.org/job#part"],
            "HB_ARTIFACT": ["https://example.org/my-file"],
        }
        for name, values in bad.items():
            for value in values:
                with self.subTest(name=name, value=value):
                    self.assertNotEqual(self.invoke("prepare", {**EVENT, name: value}).returncode, 0)
                    self.assertFalse(self.file.exists())

    def send(self, event_id, duplicate=False, **options):
        receipt = {"code": 0, "msg": "private response", "data": {"eventId": event_id, "duplicate": duplicate}}
        return self.invoke("send", {
            "HERTZBEAT_URL": "https://hb.example.org:8443/", "HERTZBEAT_TOKEN": "offline.marker",
            "RESPONSE": json.dumps(receipt), "SSLKEYLOGFILE": "debug.log", **options,
        })

    def test_send_replays_original_without_disclosing_secrets(self):
        self.assertEqual(self.invoke("prepare", EVENT).returncode, 0)
        original = self.file.read_text()
        for duplicate in (False, True):
            result = self.send(json.loads(original)["eventId"], duplicate)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn(str(duplicate).lower(), result.stdout)
            call = json.loads(self.log.read_text())
            self.assertEqual(call["body"], original)
            self.assertFalse(call["exported"])
            self.assertFalse(call["tls_debug"])
            self.assertTrue(call["header"])
            args = call["args"]
            self.assertNotIn("offline.marker", str(args))
            self.assertEqual(args[0], "-q")
            self.assertIn("https://hb.example.org:8443/api/delivery/events", args)
            self.assertIn("@-", args)
            self.assertIn("--globoff", args)
            self.assertEqual(args[args.index("--retry") + 1], "3")
            self.assertEqual(args[args.index("--noproxy") + 1], "*")
            self.assertEqual(args[args.index("--max-redirs") + 1], "0")
            self.assertEqual(args[args.index("--proto") + 1], "=https")
            self.assertFalse(set(args) & {"--location", "-L", "--insecure", "-k", "--location-trusted"})
        self.assertEqual(self.file.read_text(), original)

    def test_only_fixed_https_origins_and_single_line_tokens(self):
        self.file.write_text(json.dumps(self.prepare()))
        for url in (
            "", "http://hb.example.org", "https://hb.example.org/api", "https://hb.example.org//",
            "https://hb.example.org\\@elsewhere", "https://hb.example.org%2f", "https://hb.example.org.",
            "https://hb.example.org@elsewhere", "https://hb.example.org#fragment", "https://hb.example.org?",
            "https://hb.example.org:0", "https://hb.example.org:65536", "https://hb.example.org:0443",
            "https://{host,elsewhere}", "https://host[1-2]", "https://hb..example.org", "https://hb.example.org\n",
            "https://0x7f000001", "https://2130706433", "https://127.1", "https://0177.0.0.1",
        ):
            with self.subTest(url=url):
                self.assertNotEqual(self.send("ignore", HERTZBEAT_URL=url).returncode, 0)
                self.assertFalse(self.log.exists())
        for token in ("", "a b", "offline.marker\r\nX-Header: injected"):
            self.assertNotEqual(self.send("ignore", HERTZBEAT_TOKEN=token).returncode, 0)
            self.assertFalse(self.log.exists())

    def test_reject_redirect_error_and_mismatched_receipts(self):
        data = self.prepare()
        self.file.write_text(json.dumps(data))
        key = data["eventId"]
        for status in ("301", "302", "307", "308", "409", "503"):
            self.assertNotEqual(self.send(key, HTTP_STATUS=status).returncode, 0)
        self.assertNotEqual(self.send(key, EXIT_STATUS="28").returncode, 0)
        self.assertNotEqual(self.send("other").returncode, 0)
        self.assertNotEqual(self.send(key, duplicate="false").returncode, 0)
        receipt = {"data": {"eventId": key, "duplicate": False}, "code": 1}
        for body in ("private response", json.dumps(receipt), "{}\n" + json.dumps(dict(receipt, code=0))):
            self.assertNotEqual(self.send(key, RESPONSE=body).returncode, 0)

    def test_accept_structured_events_and_reject_invalid_files_before_send(self):
        for raw in ("", "{}", "[]", "not JSON", '{"eventId":"x"} {}', '{"eventId":"x"}' + " " * 65536):
            self.file.write_text(raw)
            self.assertNotEqual(self.send("x").returncode, 0)
            self.assertFalse(self.log.exists())
        cd = {
            "context": {"id": "deployed", "type": "dev.cdevents.service.deployed.0.3.0",
                        "source": "/cd", "specversion": "0.5.0", "timestamp": "2026-12-25T00:00:00Z"},
            "subject": {"id": "shop", "content": {"environment": {"id": "prod"}, "artifactId": "v1"}},
        }
        cloud = {"specversion": "1.0", "id": "cloud", "source": "/ci", "type": "org.example.deploy",
                 "time": "2026-12-25T00:00:00Z", "data": {"serviceName": "shop", "version": "v1", "status": "SUCCESS"}}
        for document, key in ((cd, "deployed"), (cloud, "cloud")):
            self.file.write_text(json.dumps(document))
            result = self.send(key, HERTZBEAT_URL="https://192.0.2.10:8080")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotEqual(self.send("other").returncode, 0)


if __name__ == "__main__":
    unittest.main()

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

"""Run copied VM examples on loopback. Never execute a shell command supplied by a server."""

import contextlib
import hashlib
import json
import os
import re
import secrets
import shlex
import shutil
import socket
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from versions import native, require, sha

SAMPLES = Path(__file__).with_name("samples")
START = {
    "java": "JAVA_TOOL_OPTIONS='-javaagent:./opentelemetry-javaagent.jar' java -jar application.jar",
    "node": "NODE_OPTIONS='--require @opentelemetry/auto-instrumentations-node/register' node app.js",
    "php": "OTEL_PHP_AUTOLOAD_ENABLED=true php application.php",
    "python": "opentelemetry-instrument --logs_exporter otlp python app.py",
    "dotnet": ". $HOME/.otel-dotnet-auto/instrument.sh\ndotnet Application.dll",
    "go": "go run ./cmd/application",
}
FAMILY = {
    "spring": "java",
    "express": "node",
    "laravel": "php",
    "django": "python",
    "flask": "python",
}


def exported(block, service, token, grpc, lang=None, *, anonymous=False):
    actual = {}
    for line in block.splitlines():
        directive, assignment = shlex.split(line)
        key, value = assignment.split("=", 1)
        require(directive == "export" and key not in actual, "Invalid exporter assignment")
        actual[key] = value
    expected = {
        "OTEL_EXPORTER_OTLP_ENDPOINT": "http://127.0.0.1:19487" if grpc else "http://127.0.0.1:19480/api/otlp",
        "OTEL_EXPORTER_OTLP_PROTOCOL": "grpc" if grpc else "http/protobuf",
        "OTEL_EXPORTER_OTLP_HEADERS": "Authorization=Bearer" + (" " if lang == "elixir" else "%20") + token,
        "OTEL_SERVICE_NAME": service["name"],
        "OTEL_RESOURCE_ATTRIBUTES": f"service.namespace={service['namespace']},deployment.environment.name={service['environment']},service.instance.id={service['serviceInstanceId']}",
    }
    if anonymous:
        require(lang == "swift" and not grpc and token == "", "Unexpected anonymous exporter")
        del expected["OTEL_EXPORTER_OTLP_HEADERS"]
        expected["OTEL_EXPORTER_OTLP_ENDPOINT"] = "http://127.0.0.1:4318"
    else:
        require(token, "Missing exporter token")
    require(actual == expected, "Copied exporter does not match this case")
    return actual


@contextlib.contextmanager
def psr_endpoint(tag):
    class Order(BaseHTTPRequestHandler):
        def do_GET(self):
            match = re.fullmatch(
                "00-([a-f0-9]{32})-[a-f0-9]{16}-[a-f0-9]{2}", self.headers.get("traceparent", "")
            )
            if self.path != "/orders/" + tag or not match:
                self.send_error(400)
                return
            self.send_response(200)
            self.end_headers()
            self.wfile.write((tag + " trace-id " + match[1]).encode())

        def log_message(self, *args):
            pass

    with HTTPServer(("127.0.0.1", 19520), Order) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield
        finally:
            server.shutdown()
            thread.join(5)


def run(args, cwd, env):
    completed = subprocess.run(
        args,
        env=env,
        cwd=cwd,
        timeout=95,
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        text=True,
    )
    with (cwd / "client.log").open("a") as stream:
        stream.write(re.sub(r"(?i)(bearer|authorization|password|token).*", "[private]", completed.stdout))
    require(completed.returncode == 0, "Client execution failed")
    return completed.stdout


def java(tools, case, env, blocks):
    jar = case / "opentelemetry-javaagent.jar"
    shutil.copyfile(tools / "java-agent.jar", jar)
    digest = sha(jar)
    install = blocks["install_install_and_verify_command"]
    require(
        install
        == "curl -fL -o opentelemetry-javaagent.jar https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/download/v2.34.0/opentelemetry-javaagent.jar\n"
        f"echo '{digest}  opentelemetry-javaagent.jar' | sha256sum -c -",
        "Agent version or digest changed",
    )
    require(
        digest == "da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d", "Java Agent mismatch"
    )
    modules = ["slf4j-api", "logback-core", "logback-classic"]
    if env["FRAMEWORK"] == "spring":
        modules += ["spring-" + n for n in ("aop", "beans", "boot", "context", "core", "expression")]
        modules += ["commons-logging", "micrometer-commons", "micrometer-observation"]
    (case / "lib").mkdir()
    files = []
    for name in modules:
        (lib,) = (tools.parent / "manager/lib").glob(name + "-[0-9]*.jar")
        path = "lib/" + lib.name
        (case / path).symlink_to(lib)
        files.append(path)
    javabin = tools / "jdk/bin"
    sources = ["Checkout"]
    if env["FRAMEWORK"] == "spring":
        sources.append("SpringCheckout")
    run(
        [
            javabin / "javac",
            "-proc:none",
            "-cp",
            ":".join(files),
            "-d",
            ".",
            *(SAMPLES / (name + ".java") for name in sources),
        ],
        case,
        env,
    )
    (case / "manifest").write_text("Main-Class: " + sources[-1] + "\nClass-Path: " + "\n  ".join(files) + "\n")
    run(
        [
            javabin / "jar",
            "--create",
            "--file",
            "application.jar",
            "--manifest",
            "manifest",
            *sorted(item.name for item in case.glob("*.class")),
        ],
        case,
        env,
    )
    return {
        "agent": "2.34.0",
        "agentSHA256": digest,
        "dependencies": files,
        "runtime": run([javabin / "java", "-version"], case, env).splitlines()[0],
    }, javabin


def go_example(tools, case, env, blocks):
    # Only compile reviewed guide code. The service-specific values are passed through the exporter.
    for field, digest in [
        ("start_sdk_initialization", "d381cea2e1251bb1c269898e22d4eafc107d52f19f81f5751d57d0dfc1fb0d21"),
        ("start_application_startup", "ebc78d3776e7f2b648894d8243734572c35e733e681656cd1be119e872177845"),
        ("install_install_command", "8028600b228aa1621cc18d565882610b23c6431d2dbca6483dcff60c3c6f3500"),
    ]:
        require(
            hashlib.sha256(blocks[field].encode()).hexdigest() == digest, "Unexpected Go example: " + field
        )
    app = case / "cmd/application"
    app.mkdir(parents=True)
    main = app / "main.go"
    main.write_text(
        "package main\n"
        + blocks["start_sdk_initialization"]
        + "\nfunc main(){\n"
        + blocks["start_application_startup"]
        + "\nrunOrder()\n}\n"
    )
    shutil.copyfile(SAMPLES / "order.go", app / "order.go")
    env.update(
        GOPATH=str(tools / "gopath"),
        GOCACHE=str(tools / "gocache"),
        GOPROXY="off",
        GOTOOLCHAIN="local",
        GOENV="off",
        GOMAXPROCS="2",
        CGO_ENABLED="0",
    )
    run(["go", "mod", "init", "example.invalid/checkout"], case, env)
    deps = shlex.split(blocks["install_install_command"])
    run(deps, case, env)
    require("all modules verified" in run(["go", "mod", "verify"], case, env), "Module integrity failure")
    mod = (case / "go.mod").read_text()
    require(all(dep.replace("@", " ") in mod for dep in deps[2:]), "Go module selection changed")
    runtime = run(["go", "version"], case, env).strip()
    require("go1.27.5 linux/" + os.environ["HB_RELEASE_ARCH"] in runtime, "Wrong compiler")
    return {"runtime": runtime, "modules": deps[2:], "value": main.stat().st_size, "sha256": sha(main)}, None


def prepare(framework, family, case, tools, env, blocks):
    if family == "go":
        return go_example(tools, case, env, blocks)
    if family == "java":
        return java(tools, case, env, blocks)
    install = blocks["install_install_command"]
    if family == "node":
        shutil.copyfile(SAMPLES / "app.js", case / "app.js")
        (case / "node_modules").symlink_to(tools / "node/node_modules")
        versions = {}
        for name in ("@opentelemetry/api", "@opentelemetry/auto-instrumentations-node", "express"):
            versions[name] = json.loads((case / "node_modules" / name / "package.json").read_text())["version"]
        require(
            install
            == "npm install --save @opentelemetry/api@1.10.0 @opentelemetry/auto-instrumentations-node@0.84.1",
            "Unexpected Node install",
        )
        require(
            all(name + "@" + v in install for name, v in versions.items() if name != "express"),
            "Node versions differ",
        )
        require(versions["express"] == "5.3.0", "Unexpected Express dependency")
        return dict(versions, runtime=run(["node", "--version"], case, env).strip()), None
    if family == "php":
        grpc = "OTEL_EXPORTER_OTLP_PROTOCOL='grpc'" in blocks["configure_exporter"]
        root = tools / "grpc" if grpc else tools
        phpbin = root / "php/bin"
        vendor = root / framework / "vendor"
        (case / "vendor").symlink_to(vendor)
        auto = "laravel:1.12.0" if framework == "laravel" else "psr18:1.5.0"
        require(
            install
            == "pecl install opentelemetry-1.5.0\n"
            + ("pecl install grpc-1.86.0\n" if grpc else "")
            + "composer config --no-plugins allow-plugins.tbachert/spi true\n"
            + "composer require open-telemetry/sdk:1.19.0 open-telemetry/exporter-otlp:1.7.0 open-telemetry/opentelemetry-auto-"
            + auto
            + (" open-telemetry/transport-grpc:1.4.0 grpc/grpc:1.86.0" if grpc else ""),
            "Unexpected PHP install",
        )
        require(
            blocks["install_php_extension"]
            == "[opentelemetry]\nextension=opentelemetry.so" + ("\nextension=grpc.so" if grpc else ""),
            "PHP extension missing",
        )
        packages = json.loads((vendor / "composer/installed.json").read_text())["packages"]
        deps = {pkg["name"]: pkg["version"].lstrip("v") for pkg in packages}
        require(
            deps["guzzlehttp/guzzle"] == "8.7.0"
            and (framework != "laravel" or deps["laravel/framework"] == "13.47.0"),
            "Unexpected sample application version",
        )
        for package in install.splitlines()[-1].split()[2:]:
            name, version = package.split(":")
            require(deps[name] == version, "Unexpected PHP package")
        if framework == "laravel":
            for path in ("bootstrap/cache", "storage/framework/views", "storage/logs", "config"):
                (case / path).mkdir(parents=True)
            env["APP_KEY"] = secrets.token_hex(16)
            shutil.copyfile(root / framework / "composer.json", case / "composer.json")
        shutil.copyfile(SAMPLES / "application.php", case / "application.php")
        version = run(
            [phpbin / "php", "-r", 'echo PHP_VERSION," ",phpversion("opentelemetry");'], case, env
        ).strip()
        hook = run(
            [
                phpbin / "php",
                "-r",
                r'require "vendor/autoload.php";echo get_class(\OpenTelemetry\SDK\SdkAutoloader::getHookManager())," ",phpversion("grpc");',
            ],
            case,
            env,
        ).strip()
        require(
            hook
            == r"OpenTelemetry\API\Instrumentation\AutoInstrumentation\ExtensionHookManager"
            + (" 1.86.0" if grpc else ""),
            "Disabled PHP auto-instrumentation or wrong gRPC extension",
        )
        require(version.endswith(" 1.5.0"), "Wrong PHP extension")
        return {
            "runtime": version,
            "hookManager": hook,
            "packages": {
                n: v
                for n, v in deps.items()
                if n.startswith(("open-telemetry/", "laravel/", "guzzlehttp/", "tbachert/", "grpc/"))
            },
        }, phpbin
    if family == "python":
        venv = tools / "py-sdk"
        for name in ("app.py", "settings.py"):
            shutil.copyfile(SAMPLES / name, case / name)
        env.update(VIRTUAL_ENV=str(venv), PYTHONPATH=str(case), PYTHONNOUSERSITE="1")
        if framework == "django":
            env["DJANGO_SETTINGS_MODULE"] = "settings"
        packages = [
            "opentelemetry-distro",
            "opentelemetry-exporter-otlp",
            "opentelemetry-instrumentation-logging",
        ]
        values = json.loads(
            run(
                [
                    venv / "bin/python",
                    "-c",
                    "from importlib.metadata import version;import sys,json;print(json.dumps({k:version(k) for k in sys.argv[1:]}))",
                    *packages,
                    framework,
                ],
                case,
                env,
            )
        )
        require(all(n + "==" + values[n] in install for n in packages), "Python dependency mismatch")
        return dict(values, runtime=run([venv / "bin/python", "--version"], case, env).strip()), venv / "bin"
    if family == "dotnet":
        home = tools / "dotnet"
        sdk = tools / "dotnet-sdk"
        version = (home / ".otel-dotnet-auto/VERSION").read_text().splitlines()[0]
        require(
            version == "1.20.0" and "/v" + version + "/otel-dotnet-auto-install.sh" in install,
            "Wrong .NET Agent",
        )
        env.update(DOTNET_ROOT=str(sdk), DOTNET_CLI_TELEMETRY_OPTOUT="1", DOTNET_NOLOGO="1", HOME=str(home))
        for item in (tools / "built-dotnet").glob("Application.*"):
            shutil.copyfile(item, case / item.name)
        return {
            "agent": version,
            "runtime": run([sdk / "dotnet", "--list-runtimes"], case, env).splitlines()[0].split(" [")[0],
        }, sdk
    raise ValueError("Unknown application")


def main(data):
    tag, framework, blocks = data["service"]["name"], data["framework"], data["blocks"]
    family = FAMILY.get(framework, framework)
    require(
        os.getuid() != 0
        and socket.if_nameindex() == [(1, "lo")]
        and os.getenv("HB_RELEASE_DISPOSABLE") == "1",
        "Need isolated services",
    )
    require(re.fullmatch("hb-[a-z0-9-]+", tag) and family in START, "Wrong case")
    arch = os.environ["HB_RELEASE_ARCH"]
    native(arch)
    tools = Path(os.environ["HB_RELEASE_CLIENTS"])
    case = Path(os.environ["HB_RELEASE_SCRATCH"]) / tag
    case.mkdir(mode=0o700)
    env = {
        "HOME": str(case),
        "PATH": os.environ["PATH"],
        "CASE_MARKER": tag,
        "FRAMEWORK": framework,
        "LANG": "C.UTF-8",
        "TZ": "UTC",
        "NO_PROXY": "*",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    require(blocks["start_start_command"] == START[family], "Unexpected invocation")
    exporter = exported(blocks["configure_exporter"], data["service"], data["token"], data["grpc"])
    versions, extra = prepare(framework, family, case, tools, env, blocks)
    if extra:
        env["PATH"] = str(extra) + ":" + env["PATH"]
    env.update(exporter)
    cmd = shlex.split(blocks["start_start_command"])
    if family == "dotnet":
        cmd = ["/bin/sh", "-ec", START[family]]
    elif family in ("java", "php", "node"):
        key, value = cmd.pop(0).split("=", 1)
        env[key] = value
    with psr_endpoint(tag) if framework == "php" else contextlib.nullcontext():
        result = run(cmd, case, env)
    if family == "go":
        require(f"bytes {versions['value']} sha256 {versions['sha256']}" in result, "Go response mismatch")
    match = re.search(r"order " + tag + r" trace-id ([0-9a-f]{32})", result)
    require(
        (match and int(match[1], 16)) or (family == "python" and "order " + tag + " HTTP 200" in result),
        "Missing trace propagation",
    )
    return {
        "tag": tag,
        "arch": arch,
        "framework": framework,
        "versions": versions,
        "traceId": match[1] if match else None,
        "protocol": exporter["OTEL_EXPORTER_OTLP_PROTOCOL"],
    }


if __name__ == "__main__":
    print(json.dumps(main(json.load(sys.stdin))))

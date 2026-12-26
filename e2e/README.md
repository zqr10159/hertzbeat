Please add the corresponding e2e (aka end-to-end) test cases if you add or update APIs.

## How to work
* Start and watch the [Docker Compose](https://docs.docker.com/compose/) environment
  * The Compose file is `e2e/docker-compose.yml`
  * The `testing` container uses [api-testing](https://github.com/LinuxSuRen/api-testing)
  * The main test definition file is `e2e/testsuite.yaml`
  * Before starting the suite locally, build the `apache/hertzbeat:test` image from the repository root:

    ```bash
    mvn clean -B package -Prelease -Dmaven.test.skip=true --file pom.xml
    docker build -t apache/hertzbeat:test -f script/docker/server/Dockerfile ./dist
    ```

* Run the E2E tests via [api-testing](https://github.com/LinuxSuRen/api-testing)
  * `script/ci/auth_contract_test.py` uses only the Python standard library to verify the default Basic/JWT behavior, including the absence of browser authentication challenges
  * The test cases run from top to bottom
  * You can add the necessary assertions there
  * Test data files are under `e2e/data/`
  * The test report is generated at `e2e/report/report.md`
  * HertzBeat logs are written to `e2e/logs/`

## Run locally
Please follow these steps if you want to run the E2E tests locally.

> Please make sure that Docker Compose v2 is installed

* Build the local `apache/hertzbeat:test` image from the repository root
* Change the directory to `e2e`, then run:

  ```bash
  docker compose up -d --wait hertzbeat checker
  SERVER=http://localhost:1157 python3 ../script/ci/auth_contract_test.py
  docker compose up --exit-code-from testing --remove-orphans
  ```

* If your environment uses the standalone Compose binary, use `docker-compose` instead of `docker compose`
* After the run, check `e2e/report/report.md` and `e2e/logs/` for the test result and runtime logs

## Run the service delivery cases

Use an isolated local manager with disposable data and the suite's existing login
enabled. From the repository root, run the following with Bash 4+ and
[`atest` v0.0.19](https://github.com/LinuxSuRen/api-testing/releases/tag/v0.0.19)
on your path. Set `SERVER` to the isolated manager's address.

```bash
mapfile -t cases < <(awk '/^- name: delivery[A-Z]/ {print $3}' e2e/testsuite.yaml)
((${#cases[@]})) && SERVER=http://127.0.0.1:1157 atest run \
  -p e2e/testsuite.yaml --thread 1 --level error login "${cases[@]}"
```

This selects `login` and all `delivery*` cases in suite order. They create a
unique service, confirm code locations and a pipeline, check event replay and
conflicts, and read changes by service identity and entity ID. They also verify
that resolving a name shared by two environments returns an ambiguous result.

The code location cases use the quoted `revision` from a settings response as
`If-Match` on PUT and DELETE. They check that stale writes return HTTP 412,
unquoted revisions return HTTP 400, and clients can still omit the header.

The final cases remove the repository and delete the service. Deployment events
remain in append-only history. If a run stops early, the service may remain too.

## Trace operation queries

From the repository root, use JDK 25, Python 3 and the standard web app dependencies.
The wire test sends the Explore client's serialized requests to the Spring controller
and checks the returned receipts in the TypeScript client. It needs no running server.
The public API test uses Docker to verify inclusion and exclusion for the same service
in different environments against GreptimeDB.

```bash
script/ci/verify-trace-operation-wire.sh
./mvnw -pl hertzbeat-e2e/hertzbeat-observability-e2e -am \
  -Dtest=AuthenticatedGreptimeThreeSignalPublicApiE2eTest \
  -Dsurefire.failIfNoSpecifiedTests=false -Dmaven.test.skip=false test
```

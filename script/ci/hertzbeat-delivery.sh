#!/usr/bin/env bash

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

set +x
set -euo pipefail
umask 077
export LC_ALL=C
# Keep the bearer out of all child environments, including jq's $ENV.
export -n HERTZBEAT_TOKEN

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

# Only canonical IPv4 or DNS, an optional decimal port, and plain path segments.
# Validate the original bytes before a URL parser can reinterpret or strip them.
check_https() {
    local name=$1 kind=$2 value=${!1-}
    local url='^https://([a-zA-Z0-9.-]+)(:([1-9][0-9]{0,4}))?(/[a-zA-Z0-9._~/-]*)?$'
    local dns='[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?'
    local octet='(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])'
    local error="Invalid $name. Supply a plain HTTPS $kind."
    [[ ${#value} -le 2048 && $value =~ $url ]] || fail "$error"
    local host=${BASH_REMATCH[1]} port=${BASH_REMATCH[3]} path=${BASH_REMATCH[4]}
    [[ ${#host} -le 253 && ${port:-443} -le 65535 ]] || fail "$error"
    if [[ $host =~ ^[0-9.]+$ ]]; then
        [[ $host =~ ^$octet(\.$octet){3}$ ]] || fail "$error"
    else
        [[ $host =~ ^$dns(\.$dns)*$ && ${host##*.} =~ ^[a-zA-Z] ]] || fail "$error"
    fi
    if [[ $kind == origin ]]; then
        [[ -z $path || $path == / ]] || fail "$error"
        return
    fi
    [[ $path != *//* && $path/ != */./* && $path/ != */../* ]] || fail "$error"
    if [[ $kind == repository ]]; then
        path=${path%/}
        path=${path%.git}
        [[ $path =~ ^(/[a-zA-Z0-9_.-]+){2,}$ && $path != *.git && $path/ != */-/* && $path/ != *./* ]] \
            || fail "$error"
        [[ ${host,,} != github.com || $path =~ ^/[^/]+/[^/]+$ ]] || fail "$error"
    fi
}

digest() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum
    else
        shasum -a 256
    fi
}

prepare() {
    local file=$1 name key payload
    [[ ! -e $file && ! -L $file ]] || fail 'Output already exists. Use send to retry the saved event.'
    check_https HB_REPOSITORY_URL repository
    for name in HB_RUN_URL HB_JOB_URL HB_DEPLOYMENT_URL; do
        if [[ -n ${!name-} ]]; then check_https "$name" link; fi
    done
    if [[ ${HB_SOURCE-} == https:* ]]; then check_https HB_SOURCE link; fi

    # Hash a tuple, not delimiter-joined fields. Rebuilding with a changed time or
    # version must conflict under the same attempt and phase, never create a new ID.
    key=$(jq -acn '[$ENV.HB_SERVICE_NAMESPACE, $ENV.HB_SERVICE_NAME, $ENV.HB_ENVIRONMENT,
                    $ENV.HB_PIPELINE_ID, $ENV.HB_ATTEMPT, $ENV.HB_STATUS]' | digest)
    key=${key%% *}
    [[ $key =~ ^[a-f0-9]{64}$ ]] || fail 'Could not generate event ID.'

    payload=$(jq -ecn --arg id "hb-$key" '
        def checked($name; ok):
            if ok then . else error("Invalid or missing " + $name) end;
        def text($name; $max):
            $ENV[$name] | checked($name; type == "string" and length > 0 and length <= $max
                and (length + ([explode[] | select(. > 65535)] | length) <= $max)
                and (test("\\A\\s|\\s\\z|[\\p{Cc}\\p{Cf}]") | not));
        def field($name; $max):
            text($name; $max) | checked($name; (contains("://") or startswith("//")) | not);
        def optional($name):
            $ENV[$name] | if . == "" then null else . end;

        field("HB_ATTEMPT"; 512) |
        {
            eventId: $id,
            source: (text("HB_SOURCE"; 256) | checked("HB_SOURCE";
                startswith("https://") or
                ((startswith("urn:") or (contains(":") | not)) and (test("//|[?#@\\\\]") | not)))),
            time: (if $ENV.HB_TIME_MS == null then (now * 1000 | floor) else
                $ENV.HB_TIME_MS | checked("HB_TIME_MS"; test("\\A[1-9][0-9]{0,14}\\z"))
                | tonumber | checked("HB_TIME_MS"; . <= 253402300799999) end),
            serviceName: field("HB_SERVICE_NAME"; 128),
            serviceNamespace: (if $ENV.HB_SERVICE_NAMESPACE then field("HB_SERVICE_NAMESPACE"; 128) else null end),
            environment: (if $ENV.HB_ENVIRONMENT then field("HB_ENVIRONMENT"; 128) else null end),
            version: field("HB_VERSION"; 512),
            status: ($ENV.HB_STATUS | checked("HB_STATUS";
                . == "STARTED" or . == "SUCCESS" or . == "FAILED" or . == "CANCELLED")),
            rollback: (($ENV.HB_ROLLBACK // "false") | checked("HB_ROLLBACK"; . == "true" or . == "false")
                | . == "true"),
            repositoryUrl: $ENV.HB_REPOSITORY_URL,
            commitSha: (field("HB_COMMIT_SHA"; 64) | checked("HB_COMMIT_SHA";
                test("\\A([0-9a-fA-F]{40}|[0-9a-fA-F]{64})\\z")) | ascii_downcase),
            pipelineId: (field("HB_PIPELINE_ID"; 128) | checked("HB_PIPELINE_ID";
                test("\\A[A-Za-z0-9][A-Za-z0-9._:/@-]*\\z") and (contains("..") or contains("//") | not))),
            runUrl: optional("HB_RUN_URL"),
            jobUrl: optional("HB_JOB_URL"),
            deploymentUrl: optional("HB_DEPLOYMENT_URL"),
            artifact: (if optional("HB_ARTIFACT") then field("HB_ARTIFACT"; 512) else null end),
            pullRequest: (optional("HB_PULL_REQUEST") | checked("HB_PULL_REQUEST";
                . == null or test("\\A[1-9][0-9]{0,19}\\z")))
        } | with_entries(select(.value != null))
    ')
    (( ${#payload} < 65536 )) || fail 'Event exceeds 64 KiB.'
    # Publish only fully written bytes. A hard link in the same private
    # directory also prevents two concurrent producers overwriting each other.
    pending=$(mktemp -- "$file.XXXXXXXX")
    trap 'rm -f -- "$pending"' EXIT
    printf '%s\n' "$payload" > "$pending"
    ln -- "$pending" "$file"
}

send() {
    local file=$1 id http duplicate
    unset SSLKEYLOGFILE
    check_https HERTZBEAT_URL origin
    [[ ${HERTZBEAT_TOKEN-} =~ ^[A-Za-z0-9._~+/-]+=*$ ]] || fail 'Missing or invalid HERTZBEAT_TOKEN.'
    [[ -f $file && ! -L $file ]] || fail 'Expected a saved event file.'

    # Check and send the same bounded snapshot even if the artifact is replaced.
    staging=$(mktemp -d "${TMPDIR:-/tmp}/hb-delivery.XXXXXXXX")
    trap 'rm -rf -- "$staging"' EXIT
    head -c 65537 < "$file" > "$staging/event"
    (( $(wc -c < "$staging/event") <= 65536 )) || fail 'Event exceeds 64 KiB.'
    id=$(jq -ers '
        select(length == 1) | .[0] | select(type == "object") |
        if has("specversion") then
            select(.specversion == "1.0" and (.data | type) == "object") | .id
        elif has("context") then
            select(.context.type | test("\\Adev\\.cdevents\\.service\\.deployed\\.0\\.[23]\\.0\\z")) | .context.id
        else .eventId end |
        select(type == "string" and length > 0 and length <= 192
            and (test("\\A\\s|\\s\\z|[\\p{Cc}\\p{Cf}]") | not))
    ' "$staging/event" 2>/dev/null) || fail 'Expected one deployment event with a valid ID.'

    # -q must be first. Never pass credentials as command arguments or follow
    # redirects. A file output lets curl discard transient bodies before retrying.
    http=$(printf 'Authorization: Bearer %s\n' "$HERTZBEAT_TOKEN" |
        curl -q --silent --globoff --proto '=https' --no-location --max-redirs 0 --noproxy '*' \
            --connect-timeout 5 --max-time 20 --retry 3 --retry-max-time 60 --max-filesize 65536 \
            --header @- --header 'Content-Type: application/json' --data-binary "@$staging/event" \
            --output "$staging/receipt" --write-out '%{http_code}' \
            --url "${HERTZBEAT_URL%/}/api/delivery/events" 2>/dev/null) \
        || fail 'Delivery request failed. Check the connection and retry the saved file.'
    [[ $http =~ ^[0-9]{3}$ ]] || fail 'Missing delivery HTTP status.'
    [[ $http == 200 ]] || fail "Delivery rejected (HTTP $http)."
    duplicate=$(jq -ers --arg id "$id" '
        select(length == 1) | .[0] |
        select(.code == 0 and .data.eventId == $id and (.data.duplicate | type) == "boolean") |
        .data.duplicate | tostring
    ' "$staging/receipt" 2>/dev/null) || fail 'Invalid or mismatched delivery receipt.'
    printf 'Delivery accepted (duplicate=%s).\n' "$duplicate"
}

[[ $# == 2 && -n $2 ]] || fail 'Usage: bash script/ci/hertzbeat-delivery.sh prepare|send FILE'
case $1 in
    prepare) prepare "$2" ;;
    send) send "$2" ;;
    *) fail 'Expected prepare or send.' ;;
esac

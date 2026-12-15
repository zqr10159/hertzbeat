#!/usr/bin/env bash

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

set -euo pipefail
umask 077

work=$(realpath "$1")
arch=$2
group=$3
run=$4
shift 4
test "$(id -u)" != 0
test -d "$work" && test -O "$work"
mkdir -m 700 "$work/var-log" "$work/home"
node_dir=$(dirname "$(command -v node)")

# Do only the kernel setup as root. No credentials, runner tokens, proxy or Docker
# environment are passed through. Killing the PID namespace also reaps orphan JVMs.
exec sudo -n /usr/bin/unshare --mount --net --pid --fork --kill-child --uts \
  --mount-proc --propagation private /bin/bash -ceu '
    /usr/sbin/ip link set lo up
    /usr/bin/hostname hb-release
    /usr/bin/mount --bind "$1/var-log" /var/log
    shift
    exec /usr/bin/setpriv --reuid "$1" --regid "$2" --clear-groups --no-new-privs \
      --bounding-set=-all /usr/bin/env -i "${@:3}"
  ' -- "$work" "$(id -u)" "$(id -g)" \
  HOME="$work/home" LANG=C.UTF-8 TZ=UTC USER="$(id -un)" \
  PATH="$work/tools/go/bin:$node_dir:/usr/local/bin:/usr/bin:/bin" \
  GOTOOLCHAIN=local GOMAXPROCS=2 PYTHONDONTWRITEBYTECODE=1 \
  PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:?}" \
  LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" FONTCONFIG_FILE="${FONTCONFIG_FILE:-/etc/fonts/fonts.conf}" \
  /usr/bin/python3 -B e2e/release/services.py "$work" "$arch" "$group" "$run" "$@"

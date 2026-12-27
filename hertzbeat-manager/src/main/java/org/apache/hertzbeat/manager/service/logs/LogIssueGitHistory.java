/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.manager.service.logs;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.apache.hertzbeat.manager.service.logs.LogIssueSuspectService.CommitRange;

/** Read only immutable local Git objects, with one time and output budget for the whole attribution. */
final class LogIssueGitHistory {
    static final Pattern SHA = Pattern.compile("(?:[0-9a-f]{40}|[0-9a-f]{64})");
    private static final int RANGE_LIMIT = 20;
    private static final Pattern HUNK = Pattern.compile("^@@ -[0-9]+(?:,[0-9]+)? \\+([0-9]+)(?:,([0-9]+))? @@");
    private final Path repository;
    private final long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(4);
    private int remainingBytes = 32768;

    LogIssueGitHistory(Path repository) { this.repository = repository; }

    record Match(String sha, Instant authored, LogIssueSourceFrame frame) { }

    record Result(String state, Match match, List<String> nearby) {
        static Result state(String state) { return new Result(state, null, List.of()); }
    }

    Result inspect(String revision, List<LogIssueSourceFrame> frames, Instant first) throws IOException, InterruptedException {
        if (!SHA.matcher(revision).matches() || frames.isEmpty()) return Result.state("insufficient");
        if (!"false".equals(run("rev-parse", "--is-shallow-repository").value())) return Result.state("unavailable");
        if (!isCommit(revision)
                || run("merge-base", "--is-ancestor", revision, "HEAD").code() != 0) return Result.state("unverified_revision");
        var matches = new ArrayList<Match>();
        for (var frame : frames) {
            if (blob(revision, frame.path()) == null) continue;
            var blame = run("blame", "--no-textconv", "--ignore-revs-file", "", "--incremental",
                    "-L", frame.line() + "," + frame.line(), revision, "--", frame.path());
            if (blame.code() != 0) return Result.state("insufficient");
            String hash = blame.value().split(" ", 2)[0];
            var time = blame.value().lines().filter(s -> s.startsWith("author-time ")).findFirst();
            if (!SHA.matcher(hash).matches() || time.isEmpty()) return Result.state("unavailable");
            matches.add(new Match(hash, Instant.ofEpochSecond(Long.parseLong(time.get().substring(12))), frame));
        }
        var choice = choose(matches, first);
        if (choice.match() == null) return choice;
        var winner = choice.match();
        String path = winner.frame().path();
        var history = run("log", "-6", "--no-decorate", "--no-show-signature", "--format=%H", "--ancestry-path", winner.sha() + ".." + revision, "--",
                path.contains("/") ? path.substring(0, path.lastIndexOf('/')) : ".");
        if (history.code() != 0) return Result.state("unavailable");
        var touched = matches.stream().map(Match::sha).toList();
        return new Result("matched", winner, history.value().lines().filter(s -> SHA.matcher(s).matches() && !touched.contains(s)).toList());
    }

    /** Only compare a verified match, using the same deadline and remaining bytes as inspect. */
    String compare(String baseline, String deployed, Match match) throws IOException, InterruptedException {
        if (baseline == null || baseline.equals(deployed) || baseline.length() != deployed.length()
                || match.sha().length() != deployed.length() || !SHA.matcher(deployed).matches()
                || !SHA.matcher(match.sha()).matches() || !SHA.matcher(baseline).matches() || !isCommit(baseline)
                || run("merge-base", "--is-ancestor", baseline, deployed).code() != 0
                || run("merge-base", "--is-ancestor", match.sha(), deployed).code() != 0) return null;
        var frame = match.frame();
        String before = blob(baseline, frame.path());
        String after = blob(deployed, frame.path());
        if (before == null || after == null) return null;
        int ancestry = run("merge-base", "--is-ancestor", match.sha(), baseline).code();
        if (ancestry == 0) {
            // History contains the commit. This does not establish that its line survived in the baseline tree.
            var type = run("cat-file", "-t", before);
            return type.code() == 0 && "blob".equals(type.value()) ? "existing" : null;
        }
        if (ancestry != 1) return null;
        if (before.equals(after)) return "unchanged";
        var diff = run("diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames",
                "--unified=0", "--inter-hunk-context=0", before, after, "--");
        if (diff.code() != 0) return null;
        boolean parsed = false;
        // Split only at LF. A carriage return in a source line must not introduce a synthetic hunk.
        for (String line : diff.value().split("\n")) {
            if (!line.startsWith("@@")) continue;
            var hunk = HUNK.matcher(line);
            if (!hunk.find()) return null;
            parsed = true;
            long start = Long.parseLong(hunk.group(1));
            long count = hunk.group(2) == null ? 1 : Long.parseLong(hunk.group(2));
            if (frame.line() >= start && frame.line() - start < count) return "changed";
        }
        return parsed ? "unchanged" : null;
    }

    /** Only after compare has verified both endpoints. A failed extra read must preserve that comparison. */
    CommitRange range(String baseline, String deployed) {
        if (baseline == null || deployed == null || baseline.equals(deployed) || baseline.length() != deployed.length()
                || !SHA.matcher(baseline).matches() || !SHA.matcher(deployed).matches()) return null;
        try {
            var result = run("rev-list", "--topo-order", "--no-merges", "--max-count=" + (RANGE_LIMIT + 1),
                    baseline + ".." + deployed, "--");
            if (result.code() != 0) return null;
            var commits = result.value().lines().toList();
            if (commits.size() > RANGE_LIMIT + 1 || commits.stream().anyMatch(sha -> sha.length() != deployed.length()
                    || !SHA.matcher(sha).matches() || sha.equals(baseline))) return null;
            boolean truncated = commits.size() > RANGE_LIMIT;
            return new CommitRange(truncated ? commits.subList(0, RANGE_LIMIT) : commits, truncated);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return null;
        } catch (IOException unavailable) {
            return null;
        }
    }

    private boolean isCommit(String revision) throws IOException, InterruptedException {
        var resolved = run("rev-parse", "--verify", revision + "^{commit}");
        return resolved.code() == 0 && revision.equals(resolved.value());
    }

    private String blob(String revision, String path) throws IOException, InterruptedException {
        var entry = run("ls-tree", "--format=%(objectmode) %(objectname)", revision, "--", path);
        if (entry.code() != 0) throw new IOException("Local Git tree unavailable");
        // A symlink also names a blob. Only regular files at the exact same path can be compared.
        String[] parts = entry.value().split(" ", 2);
        return parts.length == 2 && ("100644".equals(parts[0]) || "100755".equals(parts[0]))
                && SHA.matcher(parts[1]).matches() ? parts[1] : null;
    }

    static Result choose(List<Match> matches, Instant first) {
        var eligible = matches.stream().filter(m -> m.authored().isBefore(first) && !m.authored().isBefore(first.minus(Duration.ofDays(90))))
                .sorted(Comparator.comparing(Match::authored).reversed()).toList();
        if (eligible.isEmpty()) return Result.state("insufficient");
        var winner = eligible.getFirst();
        if (eligible.stream().anyMatch(m -> m.authored().equals(winner.authored()) && !m.sha().equals(winner.sha()))) {
            return Result.state("ambiguous");
        }
        return new Result("matched", winner, List.of());
    }

    private record Output(int code, String value) { }

    private Output run(String... arguments) throws IOException, InterruptedException {
        long remaining = deadline - System.nanoTime();
        if (remaining <= 0) throw new IOException("Local Git lookup timed out");
        var cmd = new ArrayList<>(List.of("git", "--no-pager", "--no-optional-locks", "--no-lazy-fetch", "--no-replace-objects",
                "--literal-pathspecs", "-c", "protocol.allow=never", "-c", "core.fsmonitor=false", "-C", repository.toString()));
        cmd.addAll(Arrays.asList(arguments));
        var builder = new ProcessBuilder(cmd).redirectError(ProcessBuilder.Redirect.DISCARD);
        var env = builder.environment();
        env.keySet().removeIf(k -> k.startsWith("GIT_"));
        env.put("GIT_CONFIG_NOSYSTEM", "1");
        env.put("GIT_CONFIG_GLOBAL", "/dev/null");
        env.put("GIT_TERMINAL_PROMPT", "0");
        env.put("GIT_ALLOW_PROTOCOL", "");
        var process = builder.start();
        try {
            process.getOutputStream().close();
            int limit = remainingBytes;
            var reader = new java.util.concurrent.FutureTask<>(() -> {
                try (var input = process.getInputStream()) {
                    return input.readNBytes(limit + 1);
                }
            });
            Thread.ofVirtual().start(reader);
            byte[] bytes;
            try { bytes = reader.get(Math.max(1, deadline - System.nanoTime()), TimeUnit.NANOSECONDS); }
            catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException failed) { throw new IOException(failed); }
            if (bytes.length > limit) throw new IOException("Local Git output exceeded the limit");
            remainingBytes -= bytes.length;
            if (!process.waitFor(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS)) throw new IOException("Local Git lookup timed out");
            return new Output(process.exitValue(), new String(bytes, StandardCharsets.UTF_8).strip());
        } finally {
            if (process.isAlive()) process.destroyForcibly();
        }
    }
}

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

package org.apache.hertzbeat.manager.service.delivery;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** Validates operator-supplied link bases and repository-relative patterns without resolving hosts or files. */
public final class CodeLocationLinks {
    private static final Map<String, String> PUBLIC_HOSTS = Map.of(
            "github.com", "github", "gitlab.com", "gitlab", "gitea.com", "gitea");
    private static final Pattern URL_SEGMENT = Pattern.compile("[a-zA-Z0-9._~-]+");
    private static final Pattern REPOSITORY_SEGMENT = Pattern.compile("[a-zA-Z0-9_.-]+");
    private static final Pattern PATH_SEGMENT = Pattern.compile("[\\p{L}\\p{N}._*?@+\\[\\]{},!-]+");

    private CodeLocationLinks() {
    }

    /** Return the canonical repository only if the original log and every supplied deployment agree. */
    public static String confirmedRepository(String configured, String reported, String... deployments) {
        if (configured == null || reported == null) {
            return null;
        }
        try {
            String expected = repository(configured, null);
            if (!expected.equals(repository(reported, null))) {
                return null;
            }
            for (String deployment : deployments) {
                if (deployment == null || !expected.equals(repository(deployment, null))) {
                    return null;
                }
            }
            return expected;
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    static String repository(String value, String provider) {
        URI uri = https(value);
        String path = path(uri);
        if (path.endsWith(".git")) {
            path = path.substring(0, path.length() - 4);
            if (path.endsWith(".git")) {
                throw invalid();
            }
        }
        String[] segments = path.split("/", -1);
        String known = PUBLIC_HOSTS.get(uri.getHost().toLowerCase(Locale.ROOT));
        boolean routed = provider != null && !"git".equals(provider);
        boolean ownerAndProject = "github".equals(known) || "github".equals(provider) || "gitea".equals(known);
        if (routed && (!PUBLIC_HOSTS.containsValue(provider) || known != null && !provider.equals(known))
                || segments.length < 3 || ownerAndProject && segments.length != 3) {
            throw invalid();
        }
        for (int i = 1; i < segments.length; i++) {
            String segment = segments[i];
            if (!REPOSITORY_SEGMENT.matcher(segment).matches() || segment.equals("-") || segment.endsWith(".")) {
                throw invalid();
            }
        }
        return origin(uri) + path;
    }

    static String pipeline(String value) {
        URI uri = https(value);
        return origin(uri) + path(uri);
    }

    static String relativePath(String value) {
        if (value.length() > 512) {
            throw invalid();
        }
        for (String segment : value.split("/", -1)) {
            if (segment.equals(".") || segment.equals("..") || !PATH_SEGMENT.matcher(segment).matches()) {
                throw invalid();
            }
        }
        return value;
    }

    private static URI https(String value) {
        if (value.length() > 2048 || value.indexOf('%') >= 0) {
            throw invalid();
        }
        URI uri;
        try {
            uri = new URI(value);
        } catch (URISyntaxException invalidUri) {
            throw invalid();
        }
        String host = uri.getHost();
        if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null || host.endsWith(".")
                || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
                || uri.getRawAuthority().endsWith(":") || uri.getPort() == 0 || uri.getPort() > 65535) {
            throw invalid();
        }
        return uri;
    }

    private static String path(URI uri) {
        String path = uri.getRawPath();
        if (path.isEmpty() || path.equals("/")) {
            return "";
        }
        if (path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        for (String segment : path.substring(1).split("/", -1)) {
            if (segment.equals(".") || segment.equals("..") || !URL_SEGMENT.matcher(segment).matches()) {
                throw invalid();
            }
        }
        return path;
    }

    private static String origin(URI uri) {
        int port = uri.getPort();
        return "https://" + uri.getHost().toLowerCase(Locale.ROOT) + (port == -1 || port == 443 ? "" : ":" + port);
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid delivery link or repository path");
    }
}

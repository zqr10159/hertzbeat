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

package org.apache.hertzbeat.manager.service.entity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.EntityMonitorBind;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.dao.EntityIdentityDao;
import org.apache.hertzbeat.manager.dao.EntityMonitorBindDao;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceAssignmentDao;
import org.apache.hertzbeat.manager.dao.ServiceChangeCatalogDao;
import org.apache.hertzbeat.manager.service.delivery.DeploymentEvent;
import org.apache.hertzbeat.manager.service.delivery.DeploymentHistory;
import org.apache.hertzbeat.manager.service.delivery.ObservedRelease;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangeResolver;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService.Request;
import org.apache.hertzbeat.manager.service.delivery.ServiceChangesService.Result;
import org.apache.hertzbeat.manager.service.delivery.ServiceRequestGroup;
import org.apache.hertzbeat.manager.service.delivery.ServiceRequestGroup.Sample;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Build;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Candidate;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.Failure;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceChanges.TraceBuild;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceContext.Deployment;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Bucket;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;
import org.springframework.web.server.ResponseStatusException;

class ServiceChangesServiceTest {
    private static final String WORKSPACE = "store";
    private static final long START = 1_000;
    private static final long END = 61_000;
    private static final Request EXACT = new Request(START, END, "cart", "shop", "prod", null, null, false);
    private static final Request ENTITY = new Request(START, END, null, null, null, 7L, null, false);
    private static final Request MONITOR = new Request(START, END, null, null, null, null, 21L, true);
    private static final Scope PROD = new Scope(WORKSPACE, START, END, null, "prod", "cart", "shop");
    private final DeploymentHistory history = mock(DeploymentHistory.class);
    private final GreptimeServiceChanges telemetry = mock(GreptimeServiceChanges.class);
    @SuppressWarnings("unchecked")
    private final ObjectProvider<GreptimeServiceChanges> provider = mock(ObjectProvider.class);
    private final EntityIdentityQueryService aliases = mock(EntityIdentityQueryService.class);
    private final ServiceAssignmentDao assignments = mock(ServiceAssignmentDao.class);
    private final ObserveEntityDao targets = mock(ObserveEntityDao.class);
    private final ServiceChangeCatalogDao catalog = mock(ServiceChangeCatalogDao.class);
    private final EntityMonitorQueryService monitors = mock(EntityMonitorQueryService.class);
    private final EntityMonitorBindQueryService binds = mock(EntityMonitorBindQueryService.class);
    private final List<ObserveEntity> registered = new ArrayList<>();
    private final List<EntityIdentity> attributes = new ArrayList<>();
    private final ObservedServiceRegistry registry = new ObservedServiceRegistry(targets, aliases, assignments);
    private final EntityWorkspaceQueryService entities = new EntityWorkspaceQueryService(targets, registry);
    private final ServiceChangeResolver resolver =
            new ServiceChangeResolver(entities, aliases, catalog, monitors, binds, history);
    private final ServiceChangesService service = new ServiceChangesService(resolver, history, provider);

    @BeforeEach
    void setUp() {
        AuthTokenRequestContext.bindWorkspaceId(WORKSPACE);
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId(WORKSPACE);
        when(targets.findServiceCandidates(eq(WORKSPACE), anyCollection())).thenAnswer(call ->
                registered.stream().flatMap(entity -> attributes.stream()
                        .filter(row -> entity.getId().equals(row.getEntityId()))
                        .map(row -> new IdentityRow(entity, row))).toList());
        when(targets.findAllByWorkspaceIdAndIdIn(eq(WORKSPACE), anyCollection())).thenAnswer(call -> {
            Collection<Long> ids = call.getArgument(1);
            return registered.stream().filter(e -> ids.contains(e.getId())).toList();
        });
    }

    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void exactAbsentDimensionsStayAbsentAndKeepPreviousSuccessOutsideTheWindowWithoutGreptime() {
        var scope = new Request(START, END, "cart", null, null, null, null, false);
        var failed = event(null, null, END, "FAILED");
        var success = event(null, null, START, "SUCCESS");
        var previous = event(null, null, START - 1, "SUCCESS");
        when(history.between(WORKSPACE, "cart", null, null, START, END)).thenReturn(List.of(failed, success));
        when(history.preceding(WORKSPACE, "cart", null, null, START)).thenReturn(Optional.of(previous));

        Result result = service.read(scope);
        assertEquals(WORKSPACE, result.workspaceId());
        assertEquals("ready", result.state());
        assertEquals(new ServiceChangeIdentity("cart", null, null), result.identity());
        assertNull(result.entityId());
        assertEquals(List.of(failed, success), result.events());
        assertEquals(previous, result.previous());
        assertEquals("unavailable", result.telemetry());
        assertTrue(result.versions().isEmpty() && result.deployments().isEmpty() && result.trend().isEmpty());
        assertTrue(result.requestGroups().isEmpty());
        assertTrue(result.candidates().isEmpty() && result.monitors().isEmpty());
        assertFalse(result.truncated());
        verify(history).between(WORKSPACE, "cart", null, null, START, END);
        verify(history).preceding(WORKSPACE, "cart", null, null, START);
        verifyNoMoreInteractions(history);
    }

    @Test
    void keepsVersionsLogDeploymentsSparseServerTrendAndNativeEventsSeparate() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        var version = new Build("span-v", null, null, 2_000, 50_000);
        var log = new Deployment(3_000, "log-v", "uid");
        when(telemetry.traceBuilds(PROD)).thenReturn(List.of(new TraceBuild(version, 11, 1, null)));
        when(telemetry.deployments(PROD)).thenReturn(List.of(log));
        when(telemetry.trend(PROD)).thenReturn(List.of(new Bucket(START, 8, 1, 16.75, null),
                new Bucket(31_000, 3, 0, null, null)));
        var nativeEvent = event("shop", "prod", 4_000, "SUCCESS");
        when(history.between(WORKSPACE, "cart", "shop", "prod", START, END)).thenReturn(List.of(nativeEvent));

        var result = service.read(EXACT);
        assertEquals("ready", result.telemetry());
        assertEquals(List.of(nativeEvent), result.events());
        assertEquals(List.of(log), result.deployments());
        assertEquals(List.of(new ObservedRelease("span-v", 2_000, 50_000, List.of("traces"), List.of())), result.versions());
        assertEquals(List.of(new ServiceRequestGroup("span-v", null, null, 11, 1, null)), result.requestGroups());
        assertEquals(2, result.trend().size());
        var first = result.trend().getFirst();
        assertEquals(START, first.time());
        assertEquals(8, first.requests());
        assertEquals(1, first.errors());
        assertEquals(16.75, first.latencyP95Ms());
        assertNull(result.trend().getLast().latencyP95Ms());
        assertNull(result.previous());
    }

    @Test
    void joinsVersionsWithoutCombiningUnrelatedSourceAttributes() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        String url = "https://git.example.net/team/cart";
        String sha = "a".repeat(40);
        when(telemetry.traceBuilds(PROD)).thenReturn(List.of(new TraceBuild(new Build("v2", url, sha, 3_000, 6_000), 0, 0, null)));
        when(telemetry.logBuilds(PROD)).thenReturn(List.of(
                new Build("v2", url + ".git", "A".repeat(40), 2_000, 5_000),
                new Build("v2", url, "b".repeat(64), 4_000, 7_000),
                new Build("v1", null, sha, 2_000, 2_000)));
        when(telemetry.metricBuilds(PROD)).thenReturn(List.of(
                new Build("v1", url, null, 3_000, 4_000),
                new Build("v2", null, null, 5_000, 8_000)));
        var result = service.read(EXACT);
        assertTrue(result.requestGroups().isEmpty());
        assertEquals(List.of(
                new ObservedRelease("v2", 2_000, 8_000, List.of("traces", "logs", "metrics"), List.of(
                        new ObservedRelease.Revision(url, sha, List.of("traces", "logs")),
                        new ObservedRelease.Revision(url, "b".repeat(64), List.of("logs")))),
                new ObservedRelease("v1", 2_000, 4_000, List.of("logs", "metrics"), List.of())), result.versions());
    }

    @Test
    void mergesOnlyCanonicalResourceTuplesAndNeverFillsMissingAttributesFromOtherSignals() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        String url = "https://git.example.net/team/cart";
        String sha = "a".repeat(40);
        String other = "b".repeat(64);
        var first = new Failure("1".repeat(32), "2".repeat(16), 3_000_000_001L);
        var last = new Failure("2".repeat(32), "3".repeat(16), 3_000_999_999L);
        when(telemetry.traceBuilds(PROD)).thenReturn(List.of(
                new TraceBuild(new Build("v1", url, sha, START, END), 5, 1, first),
                new TraceBuild(new Build("v1", "https://GIT.example.net:443/team/cart.git/", "A".repeat(40), START, END), 4, 2, last),
                new TraceBuild(new Build("v1", url, other, START, END), 3, 0, null),
                new TraceBuild(new Build("v1", url, null, START, END), 1, 0, null),
                new TraceBuild(new Build("v1", null, sha, START, END), 1, 0, null),
                new TraceBuild(new Build("v1", url, "invalid", START, END), 1, 0, null),
                new TraceBuild(new Build("v1", url + "?unsafe", sha, START, END), 1, 0, null),
                new TraceBuild(new Build("v1", "http://git.example.net/team/cart", sha, START, END), 1, 0, null),
                new TraceBuild(new Build(null, url, sha, START, END), 2, 0, null),
                new TraceBuild(new Build(null, null, null, START, END), 1, 0, null),
                new TraceBuild(new Build("client", url, other, START, END), 0, 0, null)));
        when(telemetry.logBuilds(PROD)).thenReturn(List.of(new Build("v1", url, sha, START, END)));
        when(telemetry.trend(PROD)).thenReturn(List.of(new Bucket(START, 20, 3, null, null)));

        var result = service.read(EXACT);
        assertEquals("ready", result.telemetry());
        assertFalse(result.truncated());
        assertEquals(List.of(
                new ServiceRequestGroup("v1", url, sha, 9, 3, new Sample(last.traceId(), last.spanId(), 3_000)),
                new ServiceRequestGroup("v1", null, null, 5, 0, null),
                new ServiceRequestGroup("v1", url, other, 3, 0, null),
                new ServiceRequestGroup(null, url, sha, 2, 0, null),
                new ServiceRequestGroup(null, null, null, 1, 0, null)), result.requestGroups());
        assertEquals(result.trend().getFirst().requests(), result.requestGroups().stream().mapToLong(ServiceRequestGroup::requests).sum());
        assertEquals(result.trend().getFirst().errors(), result.requestGroups().stream().mapToLong(ServiceRequestGroup::errors).sum());
        assertEquals(List.of("client", "v1"), result.versions().stream().map(ObservedRelease::version).toList());
        verify(telemetry).traceBuilds(PROD);
    }

    @Test
    void tiesAcrossEquivalentRepositoriesKeepOneWholeFailedSpanInEitherOrder() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        String url = "https://git.example.net/team/cart";
        String sha = "a".repeat(40);
        var preferred = new Failure("a".repeat(32), "f".repeat(16), 2_000_000_000L);
        var other = new Failure("b".repeat(32), "1".repeat(16), 2_000_000_000L);
        var traces = List.of(new TraceBuild(new Build("v1", url, sha, START, END), 1, 1, other),
                new TraceBuild(new Build("v1", url + ".git", sha, START, END), 1, 1, preferred));
        when(telemetry.traceBuilds(PROD)).thenReturn(traces).thenReturn(traces.reversed());
        var expected = List.of(new ServiceRequestGroup("v1", url, sha, 2, 2,
                new Sample(preferred.traceId(), preferred.spanId(), 2_000)));
        assertEquals(expected, service.read(EXACT).requestGroups());
        assertEquals(expected, service.read(EXACT).requestGroups());
    }

    @Test
    void limitsRequestGroupsAfterMergingWithoutDisplacingVersionSightingsOrChangingTotals() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        var traces = new ArrayList<>(IntStream.range(0, 100)
                .mapToObj(i -> new TraceBuild(new Build("v" + i, null, null, START, END), 1, 0, null)).toList());
        traces.add(new TraceBuild(new Build(null, null, null, START, END), 10, 0, null));
        when(telemetry.traceBuilds(PROD)).thenReturn(traces);
        when(telemetry.trend(PROD)).thenReturn(List.of(new Bucket(START, 110, 0, null, null)));
        var truncated = service.read(EXACT);
        assertTrue(truncated.truncated());
        assertEquals(100, truncated.requestGroups().size());
        assertEquals(100, truncated.versions().size());
        assertEquals(110, truncated.trend().getFirst().requests());
        assertEquals(new ServiceRequestGroup(null, null, null, 10, 0, null), truncated.requestGroups().getFirst());

        traces.set(99, new TraceBuild(new Build(null, null, "invalid", START, END), 1, 0, null));
        var merged = service.read(EXACT);
        assertFalse(merged.truncated());
        assertEquals(100, merged.requestGroups().size());
        assertEquals(11, merged.requestGroups().getFirst().requests());
    }

    @Test
    void rejectsMissingTraceResultsAndRetainsIndependentEvidence() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        when(telemetry.traceBuilds(PROD)).thenReturn(null);
        when(telemetry.trend(PROD)).thenReturn(List.of(new Bucket(START, 3, 2, null, null)));
        var result = service.read(EXACT);
        assertEquals("unavailable", result.telemetry());
        assertTrue(result.requestGroups().isEmpty());
        assertEquals(3, result.trend().getFirst().requests());
    }

    @Test
    void stillShowsLogAndMetricVersionsIfTraceStorageFailsAndOmitsUnsafeSourceReferences() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        when(telemetry.traceBuilds(PROD)).thenThrow(new IllegalStateException("unavailable"));
        when(telemetry.logBuilds(PROD)).thenReturn(List.of(
                new Build("v1", "https://user:pass@host.example/shop/cart", "f".repeat(40), 1_200, 4_000),
                new Build("v1", "https://host.example/shop/cart", "invalid", 1_100, 1_400)));
        when(telemetry.metricBuilds(PROD)).thenReturn(List.of(new Build("v3", null, null, 1_000, 1_100)));
        var result = service.read(EXACT);
        assertEquals("unavailable", result.telemetry());
        assertEquals(List.of(
                new ObservedRelease("v1", 1_100, 4_000, List.of("logs"), List.of()),
                new ObservedRelease("v3", 1_000, 1_100, List.of("metrics"), List.of())), result.versions());
    }

    @Test
    void marksPartialResultsWhenCombinedVersionsExceedTheLimit() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        when(telemetry.metricBuilds(PROD)).thenReturn(IntStream.range(0, 80)
                .mapToObj(i -> new Build("v" + i, null, null, START, START + i)).toList());
        when(telemetry.logBuilds(PROD)).thenReturn(IntStream.range(80, 140)
                .mapToObj(i -> new Build("v" + i, null, null, START, START + i)).toList());
        var result = service.read(EXACT);
        assertTrue(result.truncated());
        assertEquals(100, result.versions().size());
        assertEquals("v139", result.versions().getFirst().version());
    }

    @Test
    void oneBrokenSignalDoesNotEraseSuccessfulReadsOrPromoteAnOutageToAnEmptySuccess() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        when(telemetry.traceBuilds(PROD)).thenThrow(new IllegalStateException("trace table unavailable"));
        var log = new Deployment(3_000, null, "uid");
        when(telemetry.deployments(PROD)).thenReturn(List.of(log));
        var events = IntStream.range(0, 101).mapToObj(i -> event("shop", "prod", END - i, "SUCCESS")).toList();
        when(history.between(WORKSPACE, "cart", "shop", "prod", START, END)).thenReturn(events);

        var result = service.read(EXACT);
        assertEquals("ready", result.state());
        assertEquals("unavailable", result.telemetry());
        assertTrue(result.versions().isEmpty());
        assertTrue(result.requestGroups().isEmpty());
        assertEquals(List.of(log), result.deployments());
        assertEquals(events.subList(0, 100), result.events());
        assertTrue(result.truncated());
    }

    @Test
    void incompleteAlertMergesNativeAndObservedCandidatesWithoutGuessingOrMergingNamespaces() {
        when(provider.getIfAvailable()).thenReturn(telemetry);
        var scope = new Scope(WORKSPACE, START, END, null, null, "cart", null);
        when(telemetry.candidates(scope, true)).thenReturn(
                List.of(new Candidate("shop", "prod"), new Candidate("other", "prod")));
        when(history.candidates(WORKSPACE, "cart", END)).thenReturn(List.of(
                event("shop", "prod", START, "STARTED"), event("shop", "stage", START - 100, "SUCCESS")));

        var result = service.read(new Request(START, END, "cart", null, null, null, null, true));
        assertUnresolved(result, "ambiguous");
        assertEquals(3, result.candidates().size());
        assertTrue(result.candidates().contains(new ServiceChangeIdentity("cart", "other", "prod")));
        assertTrue(result.candidates().contains(new ServiceChangeIdentity("cart", "shop", "stage")));
        verify(history).candidates(WORKSPACE, "cart", END);
        verifyNoMoreInteractions(history);
        verify(telemetry).candidates(scope, true);
        verifyNoMoreInteractions(telemetry);
    }

    @Test
    void partialAlertRequiresEvidenceAndSkipsOtherNamespacesEvenWhenTelemetryIsOptional() {
        var alert = new Request(START, END, "cart", "shop", null, null, null, true);
        assertUnresolved(service.read(alert), "unbound");
        var event = event("shop", "stage", START, "SUCCESS");
        when(history.candidates(WORKSPACE, "cart", END))
                .thenReturn(List.of(event("other", "prod", END, "SUCCESS"), event));
        when(history.between(WORKSPACE, "cart", "shop", "stage", START, END)).thenReturn(List.of(event));
        var result = service.read(alert);
        assertEquals("ready", result.state());
        assertEquals("unavailable", result.telemetry());
        assertEquals(new ServiceChangeIdentity("cart", "shop", "stage"), result.identity());
        assertEquals(List.of(event), result.events());
    }

    @Test
    void failedDiscoveryDoesNotSelectTheOnlyKnownEntryWhileExactReadsStillWork() {
        var alert = new Request(START, END, "cart", "shop", null, null, null, true);
        when(provider.getIfAvailable()).thenReturn(telemetry);
        when(telemetry.candidates(any(), eq(false))).thenThrow(new IllegalStateException("discovery failed"));
        var event = event("shop", "prod", END, "SUCCESS");
        when(history.candidates(WORKSPACE, "cart", END)).thenReturn(List.of(event));
        var result = service.read(alert);
        assertUnresolved(result, "ambiguous");
        assertEquals("unavailable", result.telemetry());
        assertEquals(List.of(new ServiceChangeIdentity("cart", "shop", "prod")), result.candidates());
        when(history.between(WORKSPACE, "cart", "shop", "prod", START, END)).thenReturn(List.of(event));
        assertEquals(List.of(event), service.read(EXACT).events());
    }

    @Test
    void failedProviderInitializationCannotConfirmAnIncompleteAlertButStillAllowsExactHistory() {
        when(provider.getIfAvailable()).thenThrow(new IllegalStateException("telemetry failed to start"));
        var alert = new Request(START, END, "cart", null, null, null, null, true);
        var event = event("shop", "prod", END, "SUCCESS");
        when(history.candidates(WORKSPACE, "cart", END)).thenReturn(List.of(event));
        var pending = service.read(alert);
        assertUnresolved(pending, "ambiguous");
        assertEquals("unavailable", pending.telemetry());
        assertEquals(List.of(new ServiceChangeIdentity("cart", "shop", "prod")), pending.candidates());
        when(history.between(WORKSPACE, "cart", "shop", "prod", START, END)).thenReturn(List.of(event));
        var exact = service.read(EXACT);
        assertEquals("unavailable", exact.telemetry());
        assertEquals(List.of(event), exact.events());
    }

    @Test
    void telemetryAloneCanResolveRegisteredAliasesWithoutInventingReleases() {
        register(7, "cart", "shop", null);
        when(provider.getIfAvailable()).thenReturn(telemetry);
        var scope = new Scope(WORKSPACE, START, END, null, null, "cart", "shop");
        when(telemetry.candidates(scope, false)).thenReturn(List.of(new Candidate("shop", "prod")));
        var result = service.read(ENTITY);
        assertEquals("ready", result.state());
        assertEquals("ready", result.telemetry());
        assertEquals("7", result.entityId());
        assertEquals(new ServiceChangeIdentity("cart", "shop", "prod"), result.identity());
        assertTrue(result.events().isEmpty() && result.deployments().isEmpty() && result.trend().isEmpty());
        assertNull(result.previous());
    }

    @Test
    void exactMissingEnvironmentDoesNotBorrowTheOnlyNamedEnvironmentRegistration() {
        register(7, "cart", "shop", "prod");
        var noEnvironment = new Request(START, END, "cart", "shop", null, null, null, false);
        var result = service.read(noEnvironment);
        assertNull(result.entityId());
        assertTrue(result.monitors().isEmpty());
        assertEquals("7", service.read(EXACT).entityId());
        verify(history).between(WORKSPACE, "cart", "shop", null, START, END);
    }

    @Test
    void manyEnvironmentsRemainAmbiguousEvenWhenTheOverflowRowIsOutsideTheHint() {
        register(7, "cart", "shop", null);
        when(history.candidates(WORKSPACE, "cart", END)).thenReturn(IntStream.range(0, 101)
                .mapToObj(i -> event(i == 0 ? "shop" : "other", "env-" + i, END - i, "SUCCESS")).toList());

        var result = service.read(ENTITY);
        assertUnresolved(result, "ambiguous");
        assertTrue(result.truncated());
        assertEquals(List.of(new ServiceChangeIdentity("cart", "shop", "env-0")), result.candidates());
        verify(history).candidates(WORKSPACE, "cart", END);
        verifyNoMoreInteractions(history);
    }

    @Test
    void exactEntityHintSelectsEvenAnEnvironmentOutsideTheFirstHundred() {
        register(7, "cart", "shop", null);
        var request = new Request(START, END, "cart", "shop", "env-200", 7L, null, false);
        var entry = event("shop", "env-200", END, "SUCCESS");
        when(history.between(WORKSPACE, "cart", "shop", "env-200", START, END)).thenReturn(List.of(entry));

        var result = service.read(request);
        assertEquals("ready", result.state());
        assertEquals("7", result.entityId());
        assertEquals(List.of(entry), result.events());
        assertEquals(new ServiceChangeIdentity("cart", "shop", "env-200"), result.identity());
    }

    @Test
    void registeredAliasAndMonitorUseTheSameExactDeploymentAndIgnoreForeignOrConflictingOwners() {
        register(7, "cart", "shop", null);
        var monitor = monitor(WORKSPACE);
        monitor.setAnnotations(Map.of("service.name", "cart", "deployment.environment.name", "prod"));
        when(monitors.findMonitor(21)).thenReturn(Optional.of(monitor));
        when(binds.findMonitorBindsByMonitorId(21L)).thenReturn(List.of(binding(7, "active"), binding(8, "inactive")));
        when(catalog.monitors(eq(WORKSPACE), eq(7L), any())).thenReturn(List.of(monitor, monitor("foreign")));

        var result = service.read(MONITOR);
        assertEquals("ready", result.state());
        assertEquals("7", result.entityId());
        assertEquals(new ServiceChangeIdentity("cart", "shop", "prod"), result.identity());
        assertEquals(1, result.monitors().size());
        assertEquals("21", result.monitors().getFirst().id());
        assertEquals("checkout probe", result.monitors().getFirst().name());
        verify(history).between(WORKSPACE, "cart", "shop", "prod", START, END);

        monitor.setLabels(Map.of("service.name", "another"));
        assertUnresolved(service.read(MONITOR), "ambiguous");
        monitor.setLabels(Map.of());
        when(binds.findMonitorBindsByMonitorId(21L)).thenReturn(List.of(binding(7, "active"), binding(8, "active")));
        assertUnresolved(service.read(MONITOR), "ambiguous");
    }

    @Test
    void absentBindingsAndWorkspaceMismatchesCannotFallBackToMonitorDisplayNames() {
        when(monitors.findMonitor(21)).thenReturn(Optional.of(monitor(WORKSPACE)));
        assertUnresolved(service.read(MONITOR), "unbound");
        when(monitors.findMonitor(21)).thenReturn(Optional.of(monitor("other")));
        when(binds.findMonitorBindsByMonitorId(21L)).thenReturn(List.of(binding(7, "active")));
        assertUnresolved(service.read(MONITOR), "unbound");
        when(targets.findFirstByWorkspaceIdAndId(WORKSPACE, 7L)).thenReturn(Optional.of(ObserveEntity.builder()
                .id(7L).name("cart").workspaceId("other").type("service").build()));
        assertUnresolved(service.read(ENTITY), "unbound");
        verifyNoInteractions(history, telemetry);
    }

    @Test
    void operatorAssignmentOverridesAliasesAndDetachedOwnersCannotBeReattachedByHint() {
        register(7, "cart", "shop", null);
        register(8, "billing", "finance", null);
        var decision = new ServiceAssignment(new ServiceAssignment.Key(WORKSPACE, "shop", "cart"));
        decision.apply("assigned", 8L);
        when(assignments.findByWorkspaceIdAndServiceNameIn(eq(WORKSPACE), anyCollection()))
                .thenReturn(List.of(decision));
        when(catalog.assignments(eq(WORKSPACE), eq(8L), any())).thenReturn(List.of(decision));
        var request = new Request(START, END, "cart", "shop", "prod", 8L, null, false);
        assertEquals("8", service.read(request).entityId());
        assertEquals("8", service.read(EXACT).entityId());

        var stale = new Request(START, END, "cart", "shop", "prod", 7L, null, false);
        assertUnresolved(service.read(stale), "unbound");
        decision.apply("detached", null);
        assertUnresolved(service.read(stale), "unbound");
        assertNull(service.read(EXACT).entityId());
    }

    @Test
    void persistedAliasesAssignmentsAndActiveMonitorLinksResolveInTheOwningWorkspaceOnly() {
        try (var factory = new Configuration().addAnnotatedClass(ServiceAssignment.class)
                .addAnnotatedClass(ObserveEntity.class).addAnnotatedClass(EntityIdentity.class)
                .addAnnotatedClass(EntityMonitorBind.class).addAnnotatedClass(Monitor.class)
                .setProperty("hibernate.connection.url", "jdbc:h2:mem:")
                .setProperty("hibernate.hbm2ddl.auto", "create-drop").buildSessionFactory();
             var session = factory.openSession()) {
            var repositories = new JpaRepositoryFactory(session);
            var dao = repositories.getRepository(ObserveEntityDao.class);
            var identities = new EntityIdentityQueryService(repositories.getRepository(EntityIdentityDao.class));
            var registrations = new ObservedServiceRegistry(dao, identities,
                    repositories.getRepository(ServiceAssignmentDao.class));
            var real = new ServiceChangesService(new ServiceChangeResolver(
                    new EntityWorkspaceQueryService(dao, registrations), identities,
                    repositories.getRepository(ServiceChangeCatalogDao.class),
                    new EntityMonitorQueryService(repositories.getRepository(MonitorDao.class)),
                    new EntityMonitorBindQueryService(repositories.getRepository(EntityMonitorBindDao.class)),
                    history), history, provider);
            var transaction = session.beginTransaction();
            session.persist(ObserveEntity.builder().id(7L).workspaceId(WORKSPACE).type("service")
                    .source("otel_resource").name("otel-123").namespace("shop").status("unknown").build());
            session.persist(EntityIdentity.builder().entityId(7L).identityType("manual").identityKey("service.name")
                    .identityValue("cart").normalizedValue("cart").priority(100).build());
            var assignment = new ServiceAssignment(new ServiceAssignment.Key(WORKSPACE, "shop", "checkout"));
            assignment.apply("assigned", 7L);
            session.persist(assignment);
            for (long id = 21; id <= 23; id++) {
                session.persist(Monitor.builder().id(id).name("probe-" + id).workspaceId(id == 22 ? "other" : WORKSPACE)
                        .labels(Map.of("deployment.environment.name", "prod")).build());
                session.persist(EntityMonitorBind.builder().entityId(7L).monitorId(id)
                        .bindType("manual").bindSource("monitor_identity").status(id == 23 ? "inactive" : "active")
                        .score(100).build());
            }
            transaction.commit();
            session.clear();
            var event = event("shop", "prod", END, "SUCCESS");
            when(history.candidates(WORKSPACE, "cart", END)).thenReturn(List.of(event));
            when(history.between(WORKSPACE, "cart", "shop", "prod", START, END)).thenReturn(List.of(event));
            var result = real.read(ENTITY);
            assertEquals("7", result.entityId());
            assertEquals(List.of(event), result.events());
            assertEquals(List.of(new ServiceChangesService.MonitorLink("21", "probe-21")), result.monitors());
            var assigned = new Request(START, END, "checkout", null, "prod", 7L, null, false);
            assertEquals(new ServiceChangeIdentity("checkout", "shop", "prod"), real.read(assigned).identity());
            assertUnresolved(real.read(MONITOR), "ambiguous");
        }
    }

    @Test
    void duplicateAliasesDoNotChooseTheFirstOwnerAndWrongHintsDoNotChangeIdentity() {
        register(7, "cart", "shop", "prod");
        var wrong = new Request(START, END, "cart", "other", "prod", 7L, null, false);
        assertUnresolved(service.read(wrong), "unbound");
        register(8, "cart", "shop", "prod");
        assertUnresolved(service.read(ENTITY), "ambiguous");
        verifyNoInteractions(history, telemetry);
    }

    @Test
    void malformedWindowsMixedSelectorsAndUntrustedWorkspacesFailBeforeStorageReads() {
        for (var request : List.of(new Request(END, START, "cart", null, null, null, null, false),
                new Request(0, 31L * 86_400_000, "cart", null, null, null, null, false),
                new Request(START, END, null, "shop", null, null, null, false),
                new Request(START, END, "cart", " \n", null, null, null, false),
                new Request(START, END, null, null, null, 7L, 21L, false),
                new Request(START, END, null, null, null, null, -1L, false))) {
            assertEquals(400, assertThrows(ResponseStatusException.class, () -> service.read(request))
                    .getStatusCode().value());
        }
        AuthTokenRequestContext.bindWorkspaceId("foreign");
        assertEquals(403, assertThrows(ResponseStatusException.class, () -> service.read(EXACT))
                .getStatusCode().value());
        AuthTokenRequestContext.clear();
        assertEquals(403, assertThrows(ResponseStatusException.class, () -> service.read(EXACT))
                .getStatusCode().value());
        verifyNoInteractions(provider, history, assignments, targets, monitors);
    }

    private record IdentityRow(ObserveEntity getService, EntityIdentity getAttribute)
            implements ObserveEntityDao.ServiceIdentityRow {
    }

    private void register(long id, String name, String namespace, String environment) {
        var entity = ObserveEntity.builder().id(id).name("otel-" + id).type("service").workspaceId(WORKSPACE).build();
        registered.add(entity);
        when(targets.findFirstByWorkspaceIdAndId(WORKSPACE, id)).thenReturn(Optional.of(entity));
        attributes.add(EntityIdentity.builder().entityId(id).identityKey("service.name").identityValue(name).build());
        attributes.add(EntityIdentity.builder().entityId(id).identityKey("service.namespace")
                .identityValue(namespace).build());
        if (environment != null) {
            attributes.add(EntityIdentity.builder().entityId(id).identityKey("deployment.environment.name")
                    .identityValue(environment).build());
        }
        when(aliases.findIdentities(WORKSPACE, id))
                .thenReturn(attributes.stream().filter(a -> a.getEntityId() == id).toList());
    }

    private Monitor monitor(String workspace) {
        return Monitor.builder().id(21L).name("checkout probe").workspaceId(workspace).build();
    }

    private EntityMonitorBind binding(long entity, String status) {
        return EntityMonitorBind.builder().monitorId(21L).entityId(entity).status(status).build();
    }

    private DeploymentEvent event(String namespace, String environment, long time, String status) {
        return new DeploymentEvent("run-" + time, "ci", time, "cart", namespace, environment, "build-" + time,
                status, false, null, null, null, "build", null, null, null, null);
    }

    private void assertUnresolved(Result result, String state) {
        assertEquals(state, result.state());
        assertNull(result.identity());
        assertNull(result.previous());
        assertTrue(result.events().isEmpty() && result.versions().isEmpty() && result.deployments().isEmpty());
        assertTrue(result.trend().isEmpty() && result.monitors().isEmpty());
        assertTrue(result.requestGroups().isEmpty());
    }
}

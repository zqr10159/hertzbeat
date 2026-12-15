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
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	otellog "go.opentelemetry.io/otel/log"
	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/trace"
)

func runOrder() {
	sample, err := os.ReadFile("cmd/application/main.go")
	if err != nil {
		panic(err)
	}
	n, err := otel.Meter("checkout").Int64Gauge("hb_order_response_size")
	if err != nil {
		panic(err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		panic(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /checkout/{id}", func(w http.ResponseWriter, r *http.Request) {
		route := attribute.String("http.route", "/checkout/{id}")
		ctx, span := otel.Tracer("checkout").Start(r.Context(), "GET /checkout/"+r.PathValue("id"),
			trace.WithSpanKind(trace.SpanKindServer), trace.WithAttributes(route))
		defer span.End()
		w.Header().Set("X-Trace-Id", span.SpanContext().TraceID().String())
		count, err := w.Write(sample)
		if err != nil {
			panic(err)
		}
		span.SetAttributes(attribute.Int("http.response.body.size", count))
		n.Record(ctx, int64(count), metric.WithAttributes(route))
		var rec otellog.Record
		rec.SetTimestamp(time.Now())
		rec.SetBody(attribute.StringValue(fmt.Sprintf("Shipped %s %d bytes", r.PathValue("id"), count)))
		rec.SetSeverity(otellog.SeverityInfo)
		rec.AddAttributes(attribute.String("http.route", "/checkout/{id}"))
		otel.Logger("checkout").Emit(ctx, rec)
	})
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 3 * time.Second}
	go func() {
		if err := server.Serve(listener); err != http.ErrServerClosed {
			panic(err)
		}
	}()
	client := http.Client{Timeout: 5 * time.Second}
	path := "/checkout/" + os.Getenv("CASE_MARKER")
	resp, err := client.Get("http://" + listener.Addr().String() + path)
	if err != nil {
		panic(err)
	}
	body, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err != nil || resp.StatusCode != 200 || !bytes.Equal(sample, body) {
		panic("response mismatch")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil {
		panic(err)
	}
	fmt.Printf("order %s trace-id %s bytes %d sha256 %x\n", os.Getenv("CASE_MARKER"), resp.Header.Get("X-Trace-Id"), len(body), sha256.Sum256(body))
}

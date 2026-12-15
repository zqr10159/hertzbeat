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
const http = require('node:http');
const tag = process.env.CASE_MARKER;
const route = '/orders/' + tag;
const order = (req, res) => {
  if (req.url !== route || req.method !== 'GET') throw new Error('Unexpected request');
  const trace = req.headers.traceparent.split('-')[1];
  res.end(tag + ' trace-id ' + trace);
};
let handler = order;
if (process.env.FRAMEWORK === 'express') {
  handler = require('express')();
  handler.get(route, order);
}
const server = http.createServer(handler);
server.listen(0, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + server.address().port + route;
  http.get(url, { agent: false }, response => {
    let body = '';
    response.on('data', chunk => { body += chunk; });
    response.on('end', () => {
      if (response.statusCode !== 200 || !body.startsWith(tag + ' trace-id ')) throw new Error('Order mismatch');
      console.log('order ' + body);
      server.close();
    });
  });
});

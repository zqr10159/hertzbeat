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

import logging
import os
import threading
from urllib.request import urlopen
from wsgiref.simple_server import make_server

marker = os.environ["CASE_MARKER"]
route = "orders/" + marker


def shipped(request=None):
    logging.getLogger("checkout").warning("Shipped %s", marker)
    if request is None:
        return marker
    from django.http import HttpResponse

    return HttpResponse(marker)


if os.environ["FRAMEWORK"] == "django":
    from django.core.wsgi import get_wsgi_application
    from django.urls import path

    urlpatterns = [path(route, shipped)]
    app = get_wsgi_application()
else:
    from flask import Flask

    app = Flask(__name__)
    app.get("/" + route)(shipped)

with make_server("127.0.0.1", 0, app) as server:
    worker = threading.Thread(target=server.handle_request, daemon=True)
    worker.start()
    with urlopen(f"http://127.0.0.1:{server.server_port}/{route}", timeout=8) as response:
        if response.status != 200 or response.read().decode() != marker:
            raise RuntimeError("Unexpected order readback")
    worker.join(8)
    if worker.is_alive():
        raise RuntimeError("Application did not finish")
    print("order", marker, "HTTP 200")

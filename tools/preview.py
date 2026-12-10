#!/usr/bin/env python3
"""Static local preview; no simulated printer and no device writes."""
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from functools import partial
from pathlib import Path
import argparse
p=argparse.ArgumentParser();p.add_argument('--port',type=int,default=8070);p.add_argument('--bind',default='127.0.0.1');a=p.parse_args()
root=Path(__file__).resolve().parents[1]/'web'
print(f'Local: http://{a.bind}:{a.port} (editor only; no printer)',flush=True)
ThreadingHTTPServer((a.bind,a.port),partial(SimpleHTTPRequestHandler,directory=root)).serve_forever()

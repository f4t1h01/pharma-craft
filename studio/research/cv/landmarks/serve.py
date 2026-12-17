"""Loopback-only optional live PairNet backend for the local Vision lab."""
import argparse
import base64
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import cv2
import numpy as np
import torch

from retrieve import candidates, predict, load_model, read_drawing

ROOT = Path(__file__).resolve().parent


class Handler(BaseHTTPRequestHandler):
    def send_body(self, body, kind, status=200):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get("Host") != self.server.host or self.path != "/":
            return self.send_error(404)
        self.send_body(self.server.page, "text/html; charset=utf-8")

    def do_POST(self):
        if (self.path != "/rank" or self.headers.get("Host") != self.server.host
                or self.headers.get("Origin") != "http://"+self.server.host
                or self.headers.get_content_type() != "application/json"):
            return self.send_error(403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 300000:
                return self.send_error(413)
            request = json.loads(self.rfile.read(length))
            png = base64.b64decode(request["png"],validate=True)
            if png[:8] != b"\x89PNG\r\n\x1a\n" or png[16:24] != (192).to_bytes(4,"big")*2:
                raise ValueError
            raw = cv2.imdecode(np.frombuffer(png,np.uint8),cv2.IMREAD_GRAYSCALE)
            if raw is None or raw.shape != (192,192):
                raise ValueError
            smiles = request.get("smiles","").strip()
            formula = request.get("formula","").strip()
            if len(smiles)>512 or len(formula)>80:
                raise ValueError
            pool = self.server.catalogue.copy()
            if smiles:
                pool.update(candidates([smiles]))
            if formula:
                pool = {s:f for s,f in pool.items() if f==formula}
            model = self.server.network
            if request.get("variant") == "control" and self.server.control:
                model = self.server.control
            if request.get("variant") == "multiview":
                if self.server.multiview is None:
                    raise ValueError("MultiView unavailable")
                result = self.server.multiview.predict(read_drawing(raw), pool)
            else:
                result = predict(model,raw,pool)
                result["variant"] = model[1].get("variant","base")
            for row in result["top5"]:
                row["name"]=self.server.names.get(row["smiles"],"Your candidate")
            self.send_body(json.dumps(result,allow_nan=False).encode(),"application/json")
        except (ValueError, KeyError, TypeError, AttributeError, cv2.error):
            self.send_body(b'{"error":"Use one clear diagram and a valid single SMILES up to 160 canonical characters."}',"application/json",400)


def serve(weights, port, page, multiview=None):
    for path in (weights, multiview, weights.with_name("style-control.pt")):
        if path and path.exists():
            with path.open("rb") as file:
                if file.read(42).startswith(b"version https://git-lfs.github.com/"):
                    raise SystemExit(f"Missing checkpoint {path.name}. Install Git LFS and run git lfs pull.")
    torch.set_num_threads(2)
    with HTTPServer(("127.0.0.1",port),Handler) as server:
        server.host=f"127.0.0.1:{server.server_port}"
        server.network=load_model(weights)
        control=weights.with_name("style-control.pt")
        server.control=load_model(control) if control.is_file() and weights.name=="style-mixed.pt" else None
        server.multiview = None
        if multiview:
            import sys
            sys.path.insert(0,str(ROOT.parents[1]/"therapeutic"))
            from multiview_rank import LiveRanker
            server.multiview = LiveRanker(multiview)
        server.names={}
        server.catalogue={}
        for row in json.loads((ROOT.parents[2]/"engine/catalog.json").read_text()):
            values=candidates([row["ref"]["SMILES"]])
            server.catalogue.update(values)
            server.names.update({s:row["name"] for s in values})
        server.page=page.read_bytes().replace(b'<body>', b'<body data-pairnet="live">',1)
        if server.control:
            server.page=server.page.replace(b'data-pairnet="live"',b'data-pairnet="live" data-control="yes"',1)
        if server.multiview:
            if b"dataset.multiview" not in server.page:
                raise ValueError("Regenerate the Vision Lab bundle with export.py")
            server.page=server.page.replace(b'data-pairnet="live"',b'data-pairnet="live" data-multiview="yes"',1)
        print(f"Open http://{server.host}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("weights",type=Path)
    ap.add_argument("--port",type=int,default=8787)
    ap.add_argument("--page",type=Path,default=ROOT.parents[2]/"dist/vision-lab.html")
    ap.add_argument("--multiview",type=Path,help="Optional local MultiView checkpoint")
    args=ap.parse_args()
    serve(args.weights,args.port,args.page,args.multiview)

"""In-process request telemetry: latency percentiles per route, error counts, memory.

Samples live in a fixed-size ring per route, so memory stays bounded under load and the
percentiles describe recent traffic rather than the whole uptime.
"""
import os
import threading
import time
from collections import deque

try:
    import resource
except ImportError:  # Windows dev machines
    resource = None

WINDOW = 2000


def percentile(sorted_values, p):
    if not sorted_values:
        return None
    index = max(0, min(len(sorted_values) - 1, int(-(-len(sorted_values) * p // 1)) - 1))
    return round(sorted_values[index], 3)


def current_rss_bytes():
    # /proc gives the live RSS on Linux; ru_maxrss is only the peak, used as a fallback.
    try:
        with open("/proc/self/statm") as statm:
            return int(statm.read().split()[1]) * os.sysconf("SC_PAGE_SIZE")
    except (OSError, ValueError, AttributeError):
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024 if resource else None


class Telemetry:
    def __init__(self, window=WINDOW):
        self.window = window
        self.started = time.time()
        self.lock = threading.Lock()
        self.routes = {}

    def record(self, route, status, ms):
        with self.lock:
            entry = self.routes.setdefault(
                route, {"count": 0, "errors": 0, "samples": deque(maxlen=self.window)})
            entry["count"] += 1
            entry["errors"] += status >= 500
            entry["samples"].append(ms)

    def snapshot(self):
        with self.lock:
            routes = []
            for route, entry in sorted(self.routes.items()):
                values = sorted(entry["samples"])
                routes.append({
                    "route": route, "count": entry["count"], "errors": entry["errors"],
                    "p50ms": percentile(values, 0.5), "p95ms": percentile(values, 0.95),
                    "p99ms": percentile(values, 0.99), "maxMs": percentile(values, 1.0),
                })
        usage = resource.getrusage(resource.RUSAGE_SELF) if resource else None
        return {
            "service": "chem-engine",
            "uptimeS": round(time.time() - self.started, 1),
            "memory": {"rssBytes": current_rss_bytes(),
                       "peakRssBytes": usage.ru_maxrss * 1024 if usage else None},
            "cpuSeconds": round(usage.ru_utime + usage.ru_stime, 2) if usage else None,
            "window": self.window,
            "routes": routes,
        }

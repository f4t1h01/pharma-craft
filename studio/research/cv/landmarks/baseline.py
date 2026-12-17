"""Training-free bond and atom proposal baseline for 192 px BGR structure drawings.

OpenCV's line segment detector finds edges of bond strokes. Cluster nearby ends
to recover junctions, reducing duplicate edges to a single undirected bond.
No element or bond-order classification is attempted.
"""
import cv2
import numpy as np


def baseline(image, strength=1.0):
    """Scale the endpoint merge radius with strength. Return zero-based bonds."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    # Reduce the contrast of blue notebook ruling, then compensate for shadows.
    gray = cv2.addWeighted(gray, 0.6, image[:, :, 0], 0.4, 0)
    bg = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, np.ones((13, 13), np.uint8))
    gray = cv2.divide(gray, cv2.GaussianBlur(bg, (0, 0), 4), scale=255)
    lines = cv2.createLineSegmentDetector().detect(gray)[0]
    empty = {"atoms": [], "bonds": []}
    if lines is None:
        return empty
    segments = lines.reshape(-1, 2, 2)
    # Discard very short fragments, spurious ruling and faint JPEG edges.
    ink = cv2.erode(gray, np.ones((5, 5), np.uint8))
    x, y = np.rint(segments.mean(axis=1)).astype(int).clip(0, 191).T
    length = np.linalg.norm(segments[:, 0] - segments[:, 1], axis=1)
    keep = (length >= 6) & (ink[y, x] < 205)
    if not keep.any():
        return empty
    # Structure drawings normally use approximately equal bond lengths.
    scale = float(np.percentile(length[keep], 80))
    keep &= (length > 0.45 * scale) & (length < 1.55 * scale)
    segments = segments[keep][np.argsort(-length[keep])]
    radius = max(9.9, 0.572 * scale) * strength

    # Group endpoints, longest segments first. Longer lines more often span
    # an entire bond; inner parallel strokes are shorter in aromatic rings.
    groups = []
    edges = set()
    for pair in segments:
        ids = []
        for pt in pair:
            if groups:
                delta = np.asarray(groups)[:, :2] - pt
                d2 = np.sum(delta * delta, axis=1)
                k = int(d2.argmin())
                if d2[k] <= radius * radius:
                    g = groups[k]
                    g[2] += 1
                    g[:2] += (pt - g[:2]) / g[2]
                    ids.append(k)
                    continue
            ids.append(len(groups))
            groups.append(np.array([*pt, 1.0]))
        if ids[0] != ids[1]:
            edges.add(tuple(sorted(ids)))
    atoms = [[float(x), float(y), "X"] for x, y, _ in groups]
    return {"atoms": atoms, "bonds": [list(e) for e in sorted(edges)]}

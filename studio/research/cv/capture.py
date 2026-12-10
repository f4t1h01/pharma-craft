"""Phone-capture simulator for printed structure drawings.

A clean RDKit render is "printed" on a sheet of paper that lies on a darker table, then
one acquisition factor (or all of them, mildly) is applied. Severities are drawn from a
generator seeded per (molecule, condition), so every preprocessing method sees exactly the
same degraded photo and the comparison is paired.
"""
import cv2
import numpy as np

FACTORS = ("tilt", "blur", "light", "noise", "texture")
CONDITIONS = FACTORS + ("combined",)


def place_on_sheet(render, rng):
    """Paper sheet with margins around the drawing, on a table background."""
    h, w = render.shape[:2]
    margin = int(0.18 * max(h, w))
    paper = np.full((h + 2 * margin, w + 2 * margin, 3), rng.uniform(232, 246), np.float32)
    paper[margin:margin + h, margin:margin + w] = np.minimum(
        paper[margin:margin + h, margin:margin + w], render.astype(np.float32))
    table_pad = int(0.12 * paper.shape[0])
    table_colour = rng.uniform(70, 130, 3).astype(np.float32)
    canvas = np.empty((paper.shape[0] + 2 * table_pad, paper.shape[1] + 2 * table_pad, 3), np.float32)
    canvas[:] = table_colour
    canvas[table_pad:-table_pad, table_pad:-table_pad] = paper
    return canvas


def tilt(img, rng, s=1.0):
    """Perspective of a phone held at an angle: corners move by up to ~16 % of the side."""
    h, w = img.shape[:2]
    d = lambda: rng.uniform(0.06, 0.16) * s
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = np.float32([[w * d(), h * d()], [w * (1 - d()), h * d() * 0.5],
                      [w * (1 - d() * 0.5), h * (1 - d())], [w * d() * 0.5, h * (1 - d() * 0.5)]])
    m = cv2.getPerspectiveTransform(src, dst)
    border = tuple(float(v) for v in img[2, 2])
    return cv2.warpPerspective(img, m, (w, h), flags=cv2.INTER_LINEAR, borderValue=border)


def blur(img, rng, s=1.0):
    """Defocus plus a short motion streak from hand shake."""
    sigma = rng.uniform(1.4, 2.4) * s
    out = cv2.GaussianBlur(img, (0, 0), sigma)
    length = max(3, int(rng.uniform(5, 11) * s)) | 1
    kernel = np.zeros((length, length), np.float32)
    kernel[length // 2] = 1
    rot = cv2.getRotationMatrix2D((length / 2 - 0.5, length / 2 - 0.5), rng.uniform(0, 180), 1)
    kernel = cv2.warpAffine(kernel, rot, (length, length))
    return cv2.filter2D(out, -1, kernel / max(kernel.sum(), 1e-6))


def light(img, rng, s=1.0):
    """Uneven room light (linear gradient) and a soft hand/phone shadow."""
    h, w = img.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    angle = rng.uniform(0, 2 * np.pi)
    ramp = (np.cos(angle) * xx / w + np.sin(angle) * yy / h)
    ramp = (ramp - ramp.min()) / (np.ptp(ramp) + 1e-6)
    gain = 1 - rng.uniform(0.35, 0.55) * s * ramp
    cx, cy = rng.uniform(0.2, 0.8) * w, rng.uniform(0.2, 0.8) * h
    rx, ry = rng.uniform(0.2, 0.4) * w, rng.uniform(0.15, 0.35) * h
    shadow = np.exp(-(((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2))
    gain *= 1 - rng.uniform(0.3, 0.45) * s * shadow
    return img * gain[..., None]


def noise(img, rng, s=1.0):
    """Sensor noise in low light followed by aggressive JPEG compression."""
    out = np.clip(img + rng.normal(0, rng.uniform(9, 16) * s, img.shape), 0, 255).astype(np.uint8)
    quality = int(np.clip(rng.uniform(22, 40) / max(s, 0.5), 10, 90))
    ok, buf = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return cv2.imdecode(buf, cv2.IMREAD_UNCHANGED).astype(np.float32)


def texture(img, rng, s=1.0):
    """Paper grain, faint ruled lines and show-through from the reverse page."""
    h, w = img.shape[:2]
    grain = cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 1.2)
    out = img + (grain * rng.uniform(10, 16) * s)[..., None]
    step = int(rng.uniform(26, 40))
    for y in range(int(rng.uniform(0, step)), h, step):
        out[y:y + 1] -= rng.uniform(25, 45) * s * np.array([0.6, 0.4, 0.1], np.float32)
    ghost = cv2.GaussianBlur(np.fliplr(img), (0, 0), 3)
    return out - (255 - ghost) * rng.uniform(0.08, 0.15) * s


APPLY = {"tilt": tilt, "blur": blur, "light": light, "noise": noise, "texture": texture}


def capture(render, condition, seed):
    """Return a uint8 RGB "photo" of the render under one condition."""
    rng = np.random.default_rng(seed)
    img = place_on_sheet(render, rng)
    if condition == "combined":
        # Physical order: paper -> light -> camera pose -> optics -> sensor.
        for name in ("texture", "light", "tilt", "blur", "noise"):
            img = APPLY[name](img, rng, 0.6)
    else:
        img = APPLY[condition](img, rng)
    return np.clip(img, 0, 255).astype(np.uint8)

"""Test-time input pipelines compared in the experiment.

raw      - the photo goes to the recogniser unchanged (baseline 1).
generic  - grayscale + CLAHE + mild denoise, the usual "enhance the photo" step that
           knows nothing about how the image was captured (baseline 2).
capture  - the proposed capture-aware pipeline: undo each acquisition factor in physical
           order (sheet rectification -> illumination flattening -> denoise -> deblur ->
           contrast normalisation -> crop to ink).
All three feed the same frozen MolScribe model, so any difference comes from the input.
"""
import cv2
import numpy as np


def generic(img):
    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    gray = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray)
    gray = cv2.medianBlur(gray, 3)
    return cv2.cvtColor(gray, cv2.COLOR_GRAY2RGB)


def order_corners(pts):
    pts = pts.reshape(4, 2).astype(np.float32)
    s, d = pts.sum(1), np.diff(pts, axis=1).ravel()
    return np.float32([pts[s.argmin()], pts[d.argmin()], pts[s.argmax()], pts[d.argmax()]])


def rectify(gray):
    """Find the paper sheet (largest bright quadrilateral) and warp it fronto-parallel."""
    h, w = gray.shape
    small = cv2.GaussianBlur(gray, (0, 0), 3)
    _, mask = cv2.threshold(small, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return gray, False
    sheet = max(contours, key=cv2.contourArea)
    if cv2.contourArea(sheet) < 0.2 * h * w:
        return gray, False
    quad = cv2.approxPolyDP(sheet, 0.02 * cv2.arcLength(sheet, True), True)
    if len(quad) != 4:
        quad = cv2.boxPoints(cv2.minAreaRect(sheet))
    src = order_corners(quad)
    width = int(max(np.linalg.norm(src[0] - src[1]), np.linalg.norm(src[3] - src[2])))
    height = int(max(np.linalg.norm(src[0] - src[3]), np.linalg.norm(src[1] - src[2])))
    dst = np.float32([[0, 0], [width, 0], [width, height], [0, height]])
    warped = cv2.warpPerspective(gray, cv2.getPerspectiveTransform(src, dst), (width, height),
                                 flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    inset = int(0.015 * max(width, height))  # drop the sheet edge itself
    return warped[inset:height - inset, inset:width - inset], True


def flatten_illumination(gray):
    """Divide by a background estimate that keeps paper brightness but not thin strokes."""
    k = max(15, (min(gray.shape) // 12) | 1)
    background = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    background = cv2.GaussianBlur(background, (0, 0), k / 3)
    return np.clip(gray.astype(np.float32) / np.maximum(background, 1) * 245, 0, 255).astype(np.uint8)


def crop_to_ink(gray, pad=0.06):
    ink = gray < 160
    ys, xs = np.nonzero(ink)
    if len(xs) < 30:
        return gray
    x0, x1, y0, y1 = np.percentile(xs, 0.2), np.percentile(xs, 99.8), np.percentile(ys, 0.2), np.percentile(ys, 99.8)
    p = int(pad * max(x1 - x0, y1 - y0))
    return gray[max(0, int(y0) - p):int(y1) + p, max(0, int(x0) - p):int(x1) + p]


def pad_square(gray, margin=0.1):
    """MolScribe resizes to a square without keeping the aspect ratio, so a tight
    non-square crop would stretch bond angles; pad with paper white instead."""
    h, w = gray.shape
    side = int(max(h, w) * (1 + 2 * margin))
    out = np.full((side, side), 255, np.uint8)
    y, x = (side - h) // 2, (side - w) // 2
    out[y:y + h, x:x + w] = gray
    return out


def capture_aware(img):
    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    gray, _ = rectify(gray)
    gray = flatten_illumination(gray)
    gray = cv2.fastNlMeansDenoising(gray, None, h=12, templateWindowSize=7, searchWindowSize=21)
    sharp = cv2.addWeighted(gray, 1.4, cv2.GaussianBlur(gray, (0, 0), 1.0), -0.4, 0)
    lo, hi = np.percentile(sharp, 1), np.percentile(sharp, 99)
    norm = np.clip((sharp.astype(np.float32) - lo) / max(hi - lo, 1) * 255, 0, 255).astype(np.uint8)
    # Paper texture and faint ruled lines survive as light grey; push them to white.
    norm[norm > 215] = 255
    return cv2.cvtColor(pad_square(crop_to_ink(norm)), cv2.COLOR_GRAY2RGB)


METHODS = {"raw": lambda img: img, "generic": generic, "capture": capture_aware}

"""Hand-drawn structure synthesizer with exact labels.

A molecule is laid out with RDKit and then drawn stroke by stroke: shaky bonds that stop
short of the letters, hatched and filled wedges, hand-written atom labels, a pen or pencil
colour. `photograph` puts any drawing (synthetic or real) on paper under room light.
Every function returns atom positions too, so the labels stay exact for MolScribe.
"""
import math
import random
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from rdkit import Chem, RDLogger
from rdkit.Chem import rdCoordGen, rdDepictor
from rdkit.Chem.Draw import rdMolDraw2D

HERE = Path(__file__).parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import capture as cap  # noqa: E402  studio/research/cv/capture.py

RDLogger.DisableLog("rdApp.*")
NO_AROMATICITY = Chem.SanitizeFlags.SANITIZE_ALL ^ Chem.SanitizeFlags.SANITIZE_SETAROMATICITY
SWAPS = {"C": ["Si", "Si", "Ge", "Sn"], "N": ["P", "P", "As", "B", "Sb"], "O": ["S", "S", "Se", "Te"],
         "F": ["Cl", "Br", "I", "I"], "Cl": ["F", "Br", "I", "I"], "S": ["O", "Se"]}

# Single-stroke letters on a unit box (x right, y down): a pen draws them like the bonds.
GLYPHS = {
    "C": [[(.95, .2), (.7, .02), (.35, .03), (.08, .3), (.03, .6), (.2, .92), (.55, 1), (.95, .82)]],
    "O": [[(.5, 0), (.15, .15), (0, .5), (.15, .87), (.5, 1), (.87, .85), (1, .5), (.85, .13), (.5, 0)]],
    "N": [[(.05, 1), (.08, 0)], [(.08, 0), (.9, 1)], [(.9, 1), (.95, 0)]],
    "S": [[(.9, .12), (.55, 0), (.15, .12), (.15, .36), (.5, .5), (.85, .65), (.85, .88), (.45, 1), (.05, .86)]],
    "H": [[(.08, 0), (.08, 1)], [(.9, 0), (.9, 1)], [(.08, .5), (.9, .48)]],
    "F": [[(.1, 0), (.08, 1)], [(.1, .02), (.9, 0)], [(.1, .48), (.7, .46)]],
    "P": [[(.12, 0), (.1, 1)], [(.12, .02), (.7, .02), (.92, .25), (.7, .5), (.12, .53)]],
    "B": [[(.12, 0), (.1, 1)], [(.12, .02), (.65, .03), (.8, .24), (.6, .46), (.12, .48)],
          [(.12, .48), (.75, .52), (.92, .76), (.7, .98), (.1, 1)]],
    "D": [[(.1, 0), (.1, 1)], [(.1, 0), (.6, .06), (.95, .48), (.6, .94), (.1, 1)]],
    "I": [[(.5, 0), (.5, 1)]],
    "l": [[(.5, 0), (.5, 1)]],
    "r": [[(.2, .4), (.2, 1)], [(.2, .62), (.45, .42), (.8, .42)]],
    "i": [[(.5, .42), (.5, 1)], [(.5, .2), (.52, .24)]],
    "e": [[(.1, .7), (.85, .68), (.75, .46), (.4, .42), (.12, .68), (.25, .96), (.6, 1), (.88, .88)]],
    "2": [[(.1, .2), (.45, 0), (.85, .2), (.7, .5), (.08, 1), (.92, .98)]],
    "3": [[(.1, .1), (.5, 0), (.85, .2), (.45, .46), (.9, .7), (.55, 1), (.08, .9)]],
    "4": [[(.6, 0), (.08, .62), (.95, .6)], [(.68, .3), (.66, 1)]],
    "+": [[(.5, .2), (.5, .9)], [(.12, .55), (.9, .54)]],
    "-": [[(.08, .55), (.92, .54)]],
}
WIDTH = {"l": .3, "I": .35, "i": .3, "r": .45, "e": .6}
_fonts = {}


def parse(smiles):
    """Keep the Kekule form and atom order of the string: that is what the label says."""
    params = Chem.SmilesParserParams()
    params.sanitize, params.removeHs = False, False
    mol = Chem.MolFromSmiles(smiles, params)
    if mol is None:
        return None
    try:
        Chem.SanitizeMol(mol, NO_AROMATICITY)
        if any(a.GetIsAromatic() for a in mol.GetAtoms()):
            Chem.Kekulize(mol, clearAromaticFlags=True)
        Chem.AssignStereochemistry(mol, cleanIt=True, force=True)
    except Exception:
        return None
    return mol


def in_written_order(mol):
    """Write SMILES and renumber atoms to the order in which the string mentions them."""
    smiles = Chem.MolToSmiles(mol, canonical=False)
    order = list(mol.GetPropsAsDict(True, True)["_smilesAtomOutputOrder"])
    return smiles, Chem.RenumberAtoms(mol, order)


def vary(smiles, rng):
    """Cut a smaller piece out of a PubChem molecule and sometimes swap an element."""
    mol = parse(smiles)
    if mol is None:
        return smiles
    if rng.random() < 0.6:
        cuts = [b.GetIdx() for b in mol.GetBonds() if b.GetBondType() == Chem.BondType.SINGLE and not b.IsInRing()
                and all(a.GetDegree() > 1 for a in (b.GetBeginAtom(), b.GetEndAtom()))]
        if cuts:
            edit = Chem.RWMol(mol)
            for index in rng.sample(cuts, min(len(cuts), rng.randint(1, 4))):
                bond = mol.GetBondWithIdx(index)
                edit.RemoveBond(bond.GetBeginAtomIdx(), bond.GetEndAtomIdx())
            pieces = [p for p in Chem.GetMolFrags(edit, asMols=True, sanitizeFrags=False) if p.GetNumAtoms() >= 4]
            if pieces:
                mol = rng.choice(pieces)
    if rng.random() < 0.3:
        edit = Chem.RWMol(mol)
        for _ in range(rng.choice([1, 1, 2, 3])):
            atom = edit.GetAtomWithIdx(rng.randrange(edit.GetNumAtoms()))
            options = SWAPS.get(atom.GetSymbol())
            if options and atom.GetFormalCharge() == 0 and atom.GetChiralTag() == Chem.ChiralType.CHI_UNSPECIFIED:
                atom.SetAtomicNum(Chem.GetPeriodicTable().GetAtomicNumber(rng.choice(options)))
        mol = edit
    out = Chem.MolToSmiles(mol, canonical=False)
    return out if "." not in out and parse(out) is not None else smiles


def layout(mol, rng):
    """2D coordinates in bond lengths, y down, randomly turned; wedges picked for this layout."""
    if rng.random() < 0.4:
        rdCoordGen.AddCoords(mol)
    else:
        rdDepictor.SetPreferCoordGen(False)
        rdDepictor.Compute2DCoords(mol, canonOrient=rng.random() < 0.6)
    conf = mol.GetConformer()
    xy = np.array(conf.GetPositions())[:, :2]
    lengths = [np.linalg.norm(xy[b.GetBeginAtomIdx()] - xy[b.GetEndAtomIdx()]) for b in mol.GetBonds()]
    xy = (xy - xy.mean(0)) / (np.median(lengths) if lengths else 1)
    angle = math.radians(rng.choice([0, 0, 0, 30, 60, 90, 180, 270]) + rng.gauss(0, 4))
    xy = xy @ np.array([[math.cos(angle), math.sin(angle)], [-math.sin(angle), math.cos(angle)]])
    for i, (x, y) in enumerate(xy):
        conf.SetAtomPosition(i, (float(x), float(y), 0.0))
    Chem.WedgeMolBonds(mol, conf)
    return xy * [1, -1]


def edge_matrix(mol):
    """MolScribe bond classes: 1-3 order, 5 solid wedge, 6 hashed wedge (11-x backwards)."""
    edges = np.zeros((mol.GetNumAtoms(),) * 2, dtype=np.int64)
    for bond in mol.GetBonds():
        s, t = bond.GetBeginAtomIdx(), bond.GetEndAtomIdx()
        kind = {Chem.BondDir.BEGINWEDGE: 5, Chem.BondDir.BEGINDASH: 6}.get(bond.GetBondDir())
        if kind and bond.GetBondType() == Chem.BondType.SINGLE:
            edges[s, t], edges[t, s] = kind, 11 - kind
        else:
            edges[s, t] = edges[t, s] = {1.0: 1, 2.0: 2, 3.0: 3}.get(bond.GetBondTypeAsDouble(), 1)
    return edges


class Pen:
    """Ink mask; every stroke has its own wobble, pressure and slight bend."""

    def __init__(self, size, rng):
        self.mask = np.zeros((size[1], size[0]), np.uint8)
        self.rng = rng
        self.width = rng.uniform(1.6, 5.5)
        self.shake = rng.uniform(0.2, 1.7)
        self.bend = rng.uniform(0, 0.045)
        self.font = rng.choice(sorted((HERE / "data/fonts").glob("*.ttf"))) if rng.random() < 0.35 else None
        self.letter_shake = rng.uniform(0.02, 0.09)

    def path(self, points, wobble=1.0, width=1.0):
        points = np.asarray(points, float)
        steps = np.linalg.norm(np.diff(points, axis=0), axis=1)
        total = steps.sum()
        if total < 0.5:
            cv2.circle(self.mask, tuple(int(v) for v in points[0]), max(1, round(self.width * .7)), 255, -1, cv2.LINE_AA)
            return
        n = max(3, int(total / 5))
        at = np.linspace(0, total, n)
        along = np.concatenate([[0], np.cumsum(steps)])
        line = np.stack([np.interp(at, along, points[:, k]) for k in (0, 1)], 1)
        knots = max(2, int(total / 28) + 1)
        drift = np.stack([np.interp(np.linspace(0, knots - 1, n), range(knots),
                                    [self.rng.gauss(0, self.shake * wobble) for _ in range(knots)]) for _ in (0, 1)], 1)
        line += cv2.GaussianBlur(drift.astype(np.float32), (1, 5), 0)
        pressure = self.rng.uniform(0.8, 1.15)
        for k in range(n - 1):
            thick = max(1, round(self.width * width * pressure * (1 + 0.18 * math.sin(k * .7 + pressure * 9))))
            a, b = (tuple(int(v * 8) for v in line[j]) for j in (k, k + 1))
            cv2.line(self.mask, a, b, 255, thick, cv2.LINE_AA, 3)

    def stroke(self, a, b):
        a, b = np.asarray(a, float), np.asarray(b, float)
        normal = np.array([b[1] - a[1], a[0] - b[0]]) * self.rng.gauss(0, self.bend)
        t = np.linspace(0, 1, 7)[:, None]
        self.path(a + (b - a) * t + normal * 4 * t * (1 - t))

    def letters(self, text, centre, size):
        """Write tokens [(char, script)] with the first chunk centred on the atom."""
        x, y = centre
        for char, script, dx, dy, scale in text:
            h = size * scale * self.rng.uniform(.9, 1.1)
            w = h * .72 * WIDTH.get(char, 1) * self.rng.uniform(.88, 1.12)
            left, top = x + dx * size - w / 2, y + dy * size - h / 2
            if self.font or char not in GLYPHS:
                self.typed(char, left + w / 2, top + h / 2, h)
                continue
            slant = self.rng.gauss(0, .07)
            for line in GLYPHS[char]:
                jig = [(px + self.rng.gauss(0, self.letter_shake), py + self.rng.gauss(0, self.letter_shake)) for px, py in line]
                if len(jig) > 4:
                    jig = smooth(jig)
                self.path([(left + w * px - slant * h * (py - .5), top + h * py) for px, py in jig], .35, .9)

    def typed(self, char, cx, cy, height):
        font_path = self.font or HERE / "data/fonts/PatrickHand-Regular.ttf"
        key = (font_path, int(height * 1.45))
        font = _fonts.setdefault(key, ImageFont.truetype(str(font_path), max(8, key[1])))
        box = int(height * 3) + 8
        tile = Image.new("L", (box, box))
        ImageDraw.Draw(tile).text((box / 2, box / 2), char, 255, font=font, anchor="mm",
                                  stroke_width=max(0, round((self.width - 2.5) / 2)))
        tile = np.array(tile.rotate(self.rng.gauss(0, 5), Image.BILINEAR))
        x0, y0 = int(cx - box / 2), int(cy - box / 2)
        h, w = self.mask.shape
        a, b, c, d = max(0, y0), min(h, y0 + box), max(0, x0), min(w, x0 + box)
        if b > a and d > c:
            self.mask[a:b, c:d] = np.maximum(self.mask[a:b, c:d], tile[a - y0:b - y0, c - x0:d - x0])


def smooth(points):
    """Chaikin corner cutting: turns a glyph polygon into a pen curve."""
    for _ in range(2):
        out = [points[0]]
        for (ax, ay), (bx, by) in zip(points, points[1:]):
            out += [(ax * .75 + bx * .25, ay * .75 + by * .25), (ax * .25 + bx * .75, ay * .25 + by * .75)]
        points = out + [points[-1]]
    return points


def atom_label(atom, xy, rng, show_methyl):
    """Characters around an atom as (char, is_script, dx, dy, scale); empty for a bare vertex."""
    symbol, charge, isotope = atom.GetSymbol(), atom.GetFormalCharge(), atom.GetIsotope()
    hydrogens = atom.GetTotalNumHs()
    bare = symbol == "C" and not charge and not isotope and not atom.GetNumRadicalElectrons() and atom.GetDegree() > 0
    if bare and not (show_methyl and atom.GetDegree() == 1 and hydrogens == 3):
        return []
    if symbol == "H" and isotope == 2 and rng.random() < .6:
        symbol, isotope = "D", 0
    out, offset = [], 0.0
    for char in symbol:
        out.append((char, False, offset, 0, 1))
        offset += .5 + .28 * WIDTH.get(char, 1)
    right, left = offset - .02, -.82
    here = xy[atom.GetIdx()]
    around = [xy[n.GetIdx()] - here for n in atom.GetNeighbors()]
    pull = sum((v / (np.linalg.norm(v) + 1e-6) for v in around), np.zeros(2))
    if isotope:
        digits = str(isotope)
        for k, char in enumerate(digits):
            out.append((char, True, -.55 - .38 * (len(digits) - 1 - k), -.4, .55))
        left -= .3 * len(digits)
    if hydrogens:
        vertical = len(around) >= 2 and abs(pull[0]) < .8 and abs(pull[1]) > .4
        digits = str(hydrogens) if hydrogens > 1 else ""
        if vertical:
            dy = -1.1 if pull[1] > 0 else 1.1
            out += [("H", False, 0, dy, 1)] + [(c, True, .55, dy + .35, .6) for c in digits]
        elif pull[0] > .05 and not isotope:
            base = left - (.4 if digits else 0)
            out += [("H", False, base, 0, 1)] + [(c, True, base + .55, .38, .6) for c in digits]
        else:
            out += [("H", False, right, 0, 1)] + [(c, True, right + .55, .38, .6) for c in digits]
            right += .8 + (.4 if digits else 0)
    if charge:
        sign = "+" if charge > 0 else "-"
        marks = (str(abs(charge)) if abs(charge) > 1 else "") + sign
        for k, char in enumerate(marks):
            out.append((char, True, right - .12 + .4 * k, -.55, .6))
    if len(symbol) > 1 and pull[0] > .4:  # the bond comes from the right: end the word at the atom
        out = [(char, small, dx - offset + .75, dy, scale) for char, small, dx, dy, scale in out]
    return out


def draw_molecule(smiles, rng):
    """Return (drawing RGB on white, smiles label, pixel coordinates, edges) or None."""
    mol = parse(smiles)
    if mol is None or not 2 <= mol.GetNumAtoms() <= 60:
        return None
    centres = [i for i, _ in Chem.FindMolChiralCenters(mol, useLegacyImplementation=False)
               if mol.GetAtomWithIdx(i).GetTotalNumHs() == 1]
    picked = [i for i in centres if mol.GetAtomWithIdx(i).IsInRing() and rng.random() < .5]
    if picked:
        mol = Chem.AddHs(mol, onlyOnAtoms=picked)
    smiles, mol = in_written_order(mol)
    xy = layout(mol, rng)
    edges = edge_matrix(mol)
    n = len(xy)
    xy = xy + np.array([[rng.gauss(0, 1), rng.gauss(0, 1)] for _ in range(n)]) * rng.uniform(.01, .085)
    xy = xy * [rng.uniform(.85, 1.2), 1] @ np.array([[1, rng.gauss(0, .04)], [rng.gauss(0, .04), 1]])
    span = max(np.ptp(xy, axis=0).max(), 1)
    unit = min(rng.uniform(55, 100), 900 / span)
    size = unit * rng.uniform(.28, .48)
    pad = int(size * 2.4 + 12)
    px = (xy - xy.min(0)) * unit + pad
    pen = Pen((np.ptp(px, axis=0) + 2 * pad).astype(int) + 1, rng)
    pen.width = min(pen.width, unit * .075)
    methyl = rng.random() < .1
    labels = [atom_label(a, px, rng, methyl) for a in mol.GetAtoms()]
    gap = rng.uniform(.5, .95) * size
    spread = rng.uniform(.09, .17) * unit
    rings = [list(r) for r in mol.GetRingInfo().AtomRings()]
    circles, inside = [], set()
    if rng.random() < .12:  # benzene with a circle: drawn rarely, the label stays Kekule
        for ring in rings:
            bonds = [mol.GetBondBetweenAtoms(ring[k], ring[k - 1]) for k in range(6)] if len(ring) == 6 else []
            if bonds and sum(b.GetBondType() == Chem.BondType.DOUBLE for b in bonds) == 3 \
                    and all(mol.GetAtomWithIdx(i).GetSymbol() in "CN" for i in ring):
                ids = {b.GetIdx() for b in bonds}
                if not ids & inside:
                    circles.append(px[ring].mean(0))
                    inside |= ids
    solid_style, hash_gap = rng.random(), rng.uniform(4.5, 9)
    flat_wedge = rng.uniform(.07, .16) * unit
    for bond in mol.GetBonds():
        i, j = bond.GetBeginAtomIdx(), bond.GetEndAtomIdx()
        a, b = px[i].copy(), px[j].copy()
        d = b - a
        length = np.linalg.norm(d) + 1e-6
        d /= length
        if labels[i]:
            a += d * min(gap * rng.uniform(.85, 1.2), length * .38)
        if labels[j]:
            b -= d * min(gap * rng.uniform(.85, 1.2), length * .38)
        if not labels[i]:
            a += d * rng.gauss(0, .025) * unit
        normal = np.array([-d[1], d[0]])
        kind = edges[i, j]
        order = 1 if bond.GetIdx() in inside else int(bond.GetBondTypeAsDouble())
        if kind == 5:
            quad = np.array([a, b + normal * flat_wedge, b - normal * flat_wedge])
            if solid_style < .75:
                cv2.fillPoly(pen.mask, [(quad * 8).astype(int)], 255, cv2.LINE_AA, 3)
                pen.path([quad[1], quad[2]])
            else:  # scribbled wedge
                turns = max(4, int(length / max(pen.width * 1.1, 2)))
                zig = [a + (b - a) * t + normal * flat_wedge * t * (1 if k % 2 else -1)
                       for k, t in enumerate(np.linspace(0, 1, turns))]
                pen.path(zig, .5)
        elif kind == 6:
            count = max(4, int(np.linalg.norm(b - a) / max(hash_gap, pen.width * 1.9)))
            for t in np.linspace(.06, 1, count):
                half = normal * flat_wedge * (.25 + t) * rng.uniform(.8, 1.2)
                pen.path([a + (b - a) * t - half, a + (b - a) * t + half], .4, .8)
        elif order == 1:
            pen.stroke(a, b)
        elif order == 3:
            for side in (-1, 0, 1):
                pen.stroke(a + normal * side * spread, b + normal * side * spread)
        else:
            ring = next((r for r in rings if i in r and j in r), None)
            terminal = min(bond.GetBeginAtom().GetDegree(), bond.GetEndAtom().GetDegree()) == 1
            if ring is None and (terminal or rng.random() < .3):
                for side in (-.55, .55):
                    pen.stroke(a + normal * side * spread, b + normal * side * spread)
            else:
                middle = px[ring].mean(0) if ring else px[i] + normal * rng.choice([-1, 1])
                side = 1 if np.dot(middle - px[i], normal) > 0 else -1
                trim = rng.uniform(0, .17)
                pen.stroke(a, b)
                pen.stroke(a + normal * side * spread + (b - a) * trim, b + normal * side * spread - (b - a) * trim)
    for centre in circles:
        radius = unit * rng.uniform(.42, .58)
        turn = np.linspace(0, 2 * np.pi * rng.uniform(.95, 1.06), 24) + rng.uniform(0, 6)
        pen.path(centre + radius * np.stack([np.cos(turn), np.sin(turn) * rng.uniform(.85, 1.1)], 1))
    for label, centre in zip(labels, px):
        if label:
            pen.letters(label, centre + [rng.gauss(0, .06) * size, rng.gauss(0, .06) * size], size)
    ink = pen.mask.astype(np.float32) / 255
    if rng.random() < .3:  # pencil or a dry pen: grainy, uneven ink
        grain = np.random.default_rng(rng.randrange(2**31)).normal(0, 1, ink.shape).astype(np.float32)
        ink *= np.clip(1 - rng.uniform(.15, .5) * np.abs(cv2.GaussianBlur(grain, (0, 0), .9)), 0, 1)
    colour = rng.choice([(20, 20, 24)] * 4 + [(40, 60, 160), (30, 50, 120), (90, 90, 95), (70, 70, 72), (120, 120, 122)])
    colour = np.clip(np.array(colour) + rng.uniform(-15, 25), 0, 190)
    image = 255 - ink[..., None] * (255 - colour)
    return image.astype(np.uint8), smiles, px, edges


def draw_clean(smiles, rng):
    """Printed-style RDKit depiction with varied options: the generic arm starts from this."""
    mol = parse(smiles)
    if mol is None or not 2 <= mol.GetNumAtoms() <= 60:
        return None
    smiles, mol = in_written_order(mol)
    xy = layout(mol, rng)
    edges = edge_matrix(mol)
    unit = min(rng.uniform(35, 80), 900 / max(np.ptp(xy, axis=0).max(), 1))
    side = (np.ptp(xy, axis=0) * unit + 70).astype(int)
    view = rdMolDraw2D.MolDraw2DCairo(int(max(side[0], 80)), int(max(side[1], 80)))
    options = view.drawOptions()
    options.useBWAtomPalette()
    options.bondLineWidth = rng.choice([1, 2, 2, 3])
    options.multipleBondOffset = rng.uniform(.1, .2)
    options.fixedBondLength = unit
    options.prepareMolsBeforeDrawing = False
    options.explicitMethyl = rng.random() < .1
    options.padding = .06
    view.DrawMolecule(mol)
    view.FinishDrawing()
    image = cv2.imdecode(np.frombuffer(view.GetDrawingText(), np.uint8), cv2.IMREAD_COLOR)
    px = np.array([[p.x, p.y] for p in (view.GetDrawCoords(i) for i in range(mol.GetNumAtoms()))])
    return image, smiles, px, edges


def photograph(image, px, rng):
    """Lay a drawing on plain, ruled or squared paper and take an imperfect photo of it."""
    h, w = image.shape[:2]
    scale = min(1.0, 900 / max(h, w))
    if scale < 1:
        image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        px = None if px is None else px * scale
        h, w = image.shape[:2]
    np_rng = np.random.default_rng(rng.randrange(2**31))
    pads = [int(rng.uniform(.02, .3) * max(h, w)) for _ in range(4)]
    big = cv2.copyMakeBorder(image, *pads, cv2.BORDER_CONSTANT, value=(255, 255, 255)).astype(np.float32)
    if px is not None:
        px = px + [pads[2], pads[0]]
    H, W = big.shape[:2]
    tone = np.array([rng.uniform(205, 252)] * 3) + [rng.uniform(-3, 5), 0, rng.uniform(-18, 4)]
    paper = np.ones_like(big) * np.clip(tone, 0, 255)
    kind = rng.random()
    if kind < .55:
        step = rng.uniform(.045, .13) * max(H, W)
        line = np.array(rng.choice([(150, 175, 215), (170, 170, 180), (190, 160, 175), (130, 160, 200)]), np.float32)
        strength, thick = rng.uniform(.25, .85), rng.choice([1, 1, 2])
        rule = np.zeros((H, W), np.uint8)
        for y in np.arange(rng.uniform(0, step), H, step):
            cv2.line(rule, (0, int(y)), (W, int(y + rng.gauss(0, 1))), 255, thick, cv2.LINE_AA)
        if kind < .35:
            for x in np.arange(rng.uniform(0, step), W, step):
                cv2.line(rule, (int(x), 0), (int(x + rng.gauss(0, 1)), H), 255, thick, cv2.LINE_AA)
        paper += (line - paper) * (rule[..., None] / 255.0 * strength)
    photo = (paper * big / 255.0).astype(np.float32)
    grain = cv2.GaussianBlur(np_rng.normal(0, 1, (H, W)).astype(np.float32), (0, 0), 1.2)
    photo += grain[..., None] * rng.uniform(0, 12)
    if rng.random() < .8:
        photo = cap.light(photo, np_rng, rng.uniform(.2, 1.1))
    if rng.random() < .7:
        reach = rng.uniform(.02, .12)
        corner = lambda cx, cy: [W * (cx + rng.uniform(-reach, reach)), H * (cy + rng.uniform(-reach, reach))]
        source = np.float32([[0, 0], [W, 0], [W, H], [0, H]])
        matrix = cv2.getPerspectiveTransform(source, np.float32([corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)]))
        photo = cv2.warpPerspective(photo, matrix, (W, H), borderMode=cv2.BORDER_REPLICATE)
        if px is not None:
            px = cv2.perspectiveTransform(px[None].astype(np.float32), matrix)[0]
    if rng.random() < .5:
        photo = cap.blur(photo, np_rng, rng.uniform(.2, .8))
    if rng.random() < .7:
        photo = cap.noise(np.clip(photo, 0, 255), np_rng, rng.uniform(.2, .9))
    return np.clip(photo, 0, 255).astype(np.uint8), px


if __name__ == "__main__":
    import csv
    import itertools
    import time

    rng = random.Random(3)
    rows = [r["SMILES"] for r in itertools.islice(csv.DictReader(open(sys.argv[1], encoding="utf-8")), 5000)]
    tiles, start = [], time.time()
    for k in range(35):
        item = None
        while item is None:
            item = (draw_clean if k >= 28 else draw_molecule)(vary(rng.choice(rows), rng), rng)
        image, smiles, px, edges = item
        assert len(px) == len(edges)
        if 14 <= k < 28:
            image, px = photograph(image, px, rng)
        if "dots" in sys.argv:
            image = image.copy()
            for x, y in px:
                cv2.circle(image, (int(x), int(y)), 6, (255, 0, 0), -1)
        s = 300 / max(image.shape[:2])
        image = cv2.resize(image, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
        tile = np.full((304, 304, 3), (60, 120, 200), np.uint8)
        tile[:image.shape[0], :image.shape[1]] = image
        tiles.append(tile)
    print(round((time.time() - start) / 35 * 1000), "ms per image")
    cv2.imwrite(sys.argv[2], np.vstack([np.hstack(tiles[i:i + 7]) for i in range(0, 35, 7)])[..., ::-1])

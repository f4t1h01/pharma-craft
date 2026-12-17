"""Undirected bond-order scores for coarse C/N/O/X drawings.

Accuracy conditions on finding the edge. Micro-F1 also penalizes missing and
extra edges. Only full_ordered_graph additionally requires correct atom types.
Neither coordinate labels nor bond orders encode stereochemistry here.
"""
from collections import Counter

import numpy as np

ORDERS = ("single", "double", "triple", "aromatic")


def _match(a, b):
    # Mirror evaluation.compare's greedy (distance, pred index, ref index) order
    # without importing PyTorch or requiring nonempty graphs.
    matched, used = {}, set()
    if len(a) and len(b):
        x = np.asarray([p[:2] for p in a])
        y = np.asarray([p[:2] for p in b])
        d = np.linalg.norm(x[:, None] - y[None], axis=2)
        for _, i, j in sorted((d[i, j], i, j) for i, j in zip(*np.where(d <= 4.0))):
            if i not in matched and j not in used:
                matched[i] = j
                used.add(j)
    return matched


def _counts(graph):
    if len(graph["bonds"]) != len(graph["orders"]):
        raise ValueError("Expected one order for each bond")
    counts = Counter(graph["orders"])
    if counts.keys() - set(ORDERS):
        raise ValueError("Unrecognized bond order")
    return counts


def _report(images, predicted, reference, tp, matched, singles, exact):
    def accuracy(n):
        return round(n / matched, 4) if matched else None

    def f1(n, p, r):
        return round(2 * n / (p + r), 4) if p + r else 0.0

    correct = sum(tp.values())
    p, r = sum(predicted.values()), sum(reference.values())
    by_class = {
        k: dict(tp=tp[k], predicted=predicted[k], reference=reference[k],
                f1=f1(tp[k], predicted[k], reference[k]))
        for k in ORDERS
    }
    return dict(images=images, predicted_edges=p, edges=r, matched_edges=matched,
                correct_orders=correct, matched_order_accuracy=accuracy(correct),
                single_baseline_correct=singles, single_baseline_accuracy=accuracy(singles),
                order_micro_f1=f1(correct, p, r), full_ordered_graph=exact,
                per_class=by_class)


def score_graph(pred, ref):
    """Score one graph, matching atom centers within four pixels, type agnostic."""
    predicted, reference = _counts(pred), _counts(ref)
    a, b = pred["atoms"], ref["atoms"]
    mapping = _match(a, b)
    edges = {tuple(sorted(edge)): order for edge, order in zip(ref["bonds"], ref["orders"])}
    if len(edges) != len(ref["bonds"]):
        raise ValueError("Reference graph contains duplicate bonds")

    tp = Counter()
    matched = singles = 0
    for (i, j), order in zip(pred["bonds"], pred["orders"]):
        if i not in mapping or j not in mapping:
            continue
        # A duplicate prediction remains in the precision denominator but
        # cannot match the same undirected reference bond a second time.
        expected = edges.pop(tuple(sorted((mapping[i], mapping[j]))), None)
        if expected is not None:
            matched += 1
            singles += int(expected == "single")
            if order == expected:
                tp[order] += 1
    exact = (len(mapping) == len(a) == len(b)
             and sum(tp.values()) == len(pred["bonds"]) == len(ref["bonds"])
             and all(a[i][2] == b[j][2] for i, j in mapping.items()))
    return _report(1, predicted, reference, tp, matched, singles, int(exact))


def summarize(rows):
    """Pool counts across score_graph outputs. An absent class has F1 zero."""
    predicted, reference, tp = Counter(), Counter(), Counter()
    images = matched = singles = exact = 0
    for row in rows:
        images += row["images"]
        matched += row["matched_edges"]
        singles += row["single_baseline_correct"]
        exact += row["full_ordered_graph"]
        for k, counts in row["per_class"].items():
            predicted[k] += counts["predicted"]
            reference[k] += counts["reference"]
            tp[k] += counts["tp"]
    return _report(images, predicted, reference, tp, matched, singles, exact)

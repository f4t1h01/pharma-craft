"""Score anonymous PharmaCraft SUS responses. Standard Python, no network."""
import argparse
import csv
import io
import json
import statistics
import sys
from pathlib import Path

COLUMNS = tuple(f"q{i}" for i in range(1, 11))


def sus_score(answers):
    if len(answers) != 10 or any(a not in range(1, 6) for a in answers):
        raise ValueError("Ten integers from 1 to 5 are required.")
    return 2.5 * sum(a - 1 if i % 2 == 1 else 5 - a for i, a in enumerate(answers, 1))


def summarize(stream):
    rows = csv.DictReader(stream)
    if rows.fieldnames != list(COLUMNS):
        raise ValueError("Use the exact q1 through q10 header from --template.")
    scores, incomplete = [], 0
    for row in rows:
        if None in row:
            raise ValueError(f"Row {rows.line_num} contains extra columns.")
        cells = [(row[col] or "").strip() for col in COLUMNS]
        if any(cell and cell not in {"1", "2", "3", "4", "5"} for cell in cells):
            raise ValueError(f"Row {rows.line_num} contains a value outside 1–5.")
        if not all(cells):
            incomplete += 1
            continue
        scores.append(sus_score(list(map(int, cells))))
    n = len(scores)
    average = statistics.mean(scores) if scores else None
    return {
        "complete_responses": n, "incomplete_responses_excluded": incomplete,
        "mean_sus": round(average, 2) if n else None,
        "median_sus": statistics.median(scores) if n else None,
        "sample_standard_deviation": round(statistics.stdev(scores), 2) if n >= 2 else None,
        "proposal_target": "pending_sample" if n < 15 else ("met" if average >= 68 else "below_target"),
    }


def test():
    assert sus_score([5, 1] * 5) == 100
    assert sus_score([1, 5] * 5) == 0
    assert sus_score([3] * 10) == 50
    assert sus_score([5, 4, 2, 1, 2, 3, 2, 4, 5, 2]) == 55
    header = ",".join(COLUMNS) + "\n"
    assert summarize(io.StringIO(header))["mean_sus"] is None
    csv_data = header + "5,1,5,1,5,1,5,1,5,1\n" * 15 + "5,1,5,1,5,,5,1,5,1\n"
    result = summarize(io.StringIO(csv_data))
    assert result["proposal_target"] == "met" and result["mean_sus"] == 100
    assert result["incomplete_responses_excluded"] == 1
    try:
        summarize(io.StringIO(header + "6,1,5,1,5,1,5,1,5,1\n"))
    except ValueError:
        pass
    else:
        raise AssertionError("Invalid item accepted.")
    print("Scoring and CSV checks passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    command = parser.add_mutually_exclusive_group(required=True)
    command.add_argument("--template", action="store_true", help="Print an empty CSV header")
    command.add_argument("--self-test", action="store_true", help="Run deterministic scoring checks")
    command.add_argument("--score", type=Path, help="Read an anonymized, comma-delimited UTF-8 CSV")
    args = parser.parse_args()
    if args.template:
        print(",".join(COLUMNS))
    elif args.self_test:
        test()
    else:
        try:
            with args.score.open(encoding="utf-8-sig", newline="") as data:
                print(json.dumps(summarize(data), indent=2))
        except (OSError, ValueError, csv.Error) as exc:
            print(f"Input error: {exc}", file=sys.stderr)
            sys.exit(2)

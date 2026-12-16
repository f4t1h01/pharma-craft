"""Split the DECIMER hand-drawn set by drawer, before any training.

Test drawers are never used for training or model selection. Sheets whose author is not
in the authors' table are marked 'unknown': they may share a drawer with the test set.
"""
import csv
import random
import re
from pathlib import Path

HERE = Path(__file__).parent
DATA = HERE / "data"
TEST, VAL = 1000, 300  # target number of drawings


def main():
    owner = {}
    for row in csv.reader(open(DATA / "DECIMER_HDM_Person_dataset_info.csv", encoding="utf-8-sig")):
        for sheet in row[1:]:
            if sheet.strip():
                owner[sheet.strip()] = row[0]
    items = []
    for row in csv.DictReader(open(DATA / "DECIMER_HDM_Dataset_SMILES.tsv", encoding="utf-8"), delimiter="\t"):
        person = owner.get(re.match(r"CDK_Depict_\d+", row["IDs"])[0], "unknown")
        if (DATA / "DECIMER_HDM_Dataset_Images" / f"{row['IDs']}.png").exists():
            items.append({"id": row["IDs"], "person": person, "smiles": row["SMILES"]})
    people = sorted({i["person"] for i in items} - {"unknown"})
    random.Random(2026).shuffle(people)
    part, counts = {"unknown": "unknown"}, {"test": 0, "val": 0}
    for person in people:
        size = sum(i["person"] == person for i in items)
        name = "test" if counts["test"] < TEST else "val" if counts["val"] < VAL else "train"
        part[person] = name
        if name in counts:
            counts[name] += size
    with open(HERE / "split.csv", "w", newline="\n", encoding="utf-8") as file:
        writer = csv.DictWriter(file, ["id", "person", "split", "smiles"], lineterminator="\n")
        writer.writeheader()
        writer.writerows({**i, "split": part[i["person"]]} for i in items)
    for name in ("test", "val", "train", "unknown"):
        chosen = [i for i in items if part[i["person"]] == name]
        print(name, len(chosen), "drawings,", len({i["person"] for i in chosen}), "drawers")


if __name__ == "__main__":
    main()

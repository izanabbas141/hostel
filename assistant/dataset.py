"""Turns the phrase files into one labelled dataset and checks the rules that keep the test honest.

Run:  python assistant/dataset.py
Writes assistant/data/dataset.jsonl. Nothing here reads the hostel's database.
"""
import json, random, re, sys
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).parent
SEED = 20261226
STAFF_ONLY = {"overdue_list", "month_expenses", "budget_status", "occupancy"}


def normalise(text):
    """The same clean-up as server/assistant/text.ts. Both are checked against each other by a test."""
    import unicodedata
    text = unicodedata.normalize("NFKC", text).lower()
    text = re.sub("[\u064b-\u0652\u0670\u0640\u200b-\u200f\u202a-\u202e]", "", text)  # vowel marks, stretching, invisible characters
    text = text.replace("\u064a", "\u06cc").replace("\u0649", "\u06cc").replace("\u0643", "\u06a9").replace("\u0647", "\u06c1")
    text = re.sub(r"[^\w\s]|_", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def read(path, one_per_line, each_alone=False):
    intent, group, rows = None, 0, []
    for raw in path.read_text(encoding="utf8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("== "):
            intent = line[3:]
            continue
        lang, _, rest = line.partition(": ")
        assert intent and lang in ("en", "ur", "roman"), raw
        group += 1
        for text in ([rest] if one_per_line else rest.split(" | ")):
            group += each_alone
            rows.append({"text": text.strip(), "intent": intent, "lang": lang, "group": f"{path.stem}-{group}"})
    return rows


def main():
    rows = read(HERE / "data/phrases-visitors.txt", False) + read(HERE / "data/phrases-residents-staff.txt", False)
    more = read(HERE / "data/phrases-more.txt", False, True)
    test = read(HERE / "data/test.txt", True)
    # First batch: two of the nine groups in every intent and language go to validation, always whole groups.
    groups = defaultdict(list)
    for r in rows:
        key = (r["intent"], r["lang"])
        if r["group"] not in groups[key]:
            groups[key].append(r["group"])
    rng, held = random.Random(SEED), set()
    for key in sorted(groups):
        held.update(rng.sample(groups[key], 2))
    # The later batches have one phrase in a group. One in seven goes to validation.
    batch = defaultdict(list)
    for r in more:
        batch[r["intent"], r["lang"]].append(r["group"])
    for key in sorted(batch):
        held.update(rng.sample(batch[key], round(len(batch[key]) / 7)))
    rows += more
    # Third and fourth batch: without phrases that are already there, and without any that came out close to a test line.
    known, grams = {normalise(r["text"]) for r in rows}, lambda t: {f" {t} "[i:i + 3] for i in range(len(t))}
    near = lambda a, b: len(a & b) / max(1, len(a | b)) >= 0.6
    tests = [grams(normalise(r["text"])) for r in test]
    third, dropped = [], 0
    fresh = read(HERE / "data/phrases-third.txt", False, True) + read(HERE / "data/phrases-fourth.txt", False, True)
    for r in fresh:
        t = normalise(r["text"])
        if t in known:
            continue
        if any(near(grams(t), x) for x in tests):
            dropped += 1
            continue
        known.add(t)
        third.append(r)
    for name in ("phrases-third", "phrases-fourth"):
        batch = defaultdict(list)
        for r in third:
            if r["group"].startswith(name):
                batch[r["intent"], r["lang"]].append(r["group"])
        for key in sorted(batch):
            held.update(rng.sample(batch[key], round(len(batch[key]) / 7)))
    rows += third
    # Questions the owner has checked on the dashboard. Training only, and never a text that is in the test set or already here.
    reviewed = HERE / "data/reviewed.jsonl"
    if reviewed.exists():
        for r in map(json.loads, filter(str.strip, reviewed.read_text(encoding="utf8").splitlines())):
            t = normalise(r["text"])
            if t not in known and not any(near(grams(t), x) for x in tests):
                known.add(t)
                rows.append({"text": r["text"], "intent": r["intent"], "lang": r["lang"], "group": r["group"], "by": "person"})
    print("third and fourth batch:", len(third), "phrases kept,", dropped, "left out because they were close to a test line")
    for r in rows:
        r["split"] = "validation" if r["group"] in held else "train"
    for r in test:
        r["split"] = "test"
    data = rows + test
    for r in data:
        r["written_by"], r["reviewed_by_urdu_speaker"] = r.pop("by", "machine"), False

    # The rules from the brief.
    count = Counter((r["intent"]) for r in rows)
    assert min(count.values()) >= 80, count
    lang = Counter((r["intent"], r["lang"]) for r in rows if r["written_by"] == "machine")
    for i in count:
        sizes = [lang[i, l] for l in ("en", "ur", "roman")]
        assert max(sizes) - min(sizes) <= 12, (i, sizes)
    seen = defaultdict(set)
    for r in data:
        seen[normalise(r["text"])].add((r["intent"], r["split"]))
    clash = {t: s for t, s in seen.items() if len(s) > 1}
    assert not clash, f"the same text has two labels or two splits: {clash}"
    close = sum(any(near(grams(normalise(r["text"])), grams(normalise(k["text"]))) for k in rows) for r in test)
    with open(HERE / "data/dataset.jsonl", "w", encoding="utf8", newline="\n") as f:
        for r in data:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print("examples", Counter(r["split"] for r in data), "| intents", len(count), "| smallest intent", min(count.values()))
    print("test lines that are close to a training line:", close)  # a number only, so that nobody reads test lines while writing examples


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    main()

"""Shared by the baseline, the training notebook and the evaluation."""
import json, random
from pathlib import Path

import numpy as np
from sklearn.metrics import confusion_matrix, f1_score

from dataset import HERE, SEED, STAFF_ONLY, normalise

# Common ways to spell the same Roman Urdu word. Used only to make extra TRAINING examples.
SPELLINGS = [
    ("kya", "kia", "kiya"), ("hai", "hy", "he", "h"), ("mein", "me", "mai"), ("ke", "k"), ("nahi", "nhi", "nai", "nahin"), ("abhi", "abi"), ("kaise", "kese", "kesay"),
    ("raha", "rha"), ("rahi", "rhi"), ("rahe", "rhe"), ("gaya", "gya"), ("bohat", "bht", "bahut", "boht"), ("aur", "or"), ("chahiye", "chahye", "chaiye", "chahie"),
    ("kiraya", "kraya", "kirya", "karaya"), ("kitna", "ktna", "kitnaa"), ("kitni", "ktni"), ("kitne", "ktne"), ("hoon", "hun", "hu", "hon"), ("dein", "den", "dain"), ("aap", "ap"),
    ("par", "pe", "pr"), ("batao", "btao", "bataen"), ("theek", "thik", "tek"), ("paise", "pese", "paisay"), ("jagah", "jaga", "jgah"), ("konsa", "kaunsa", "kon sa"), ("kaun", "kon"),
    ("mujhe", "muje", "mjhe"), ("mera", "mra"), ("meri", "mri"), ("room", "rum"), ("khana", "khanna"), ("mahine", "maheene", "mhine"), ("fees", "fee", "feez"), ("baqi", "baki"),
    ("kamra", "kmra"), ("hain", "hn", "hen"), ("sakta", "skta"), ("sakte", "skte"), ("raseed", "rasid", "receipt"), ("shikayat", "shikayt", "complaint"), ("tak", "tk"), ("ko", "ku"),
]
VARIANTS = {w: [v for v in group if v != w] for group in SPELLINGS for w in group[:1]}
# Habits that change many words: long vowels written short, dropped vowels, "kh" for "k", and so on.
HABITS = [("aa", "a"), ("ee", "i"), ("oo", "u"), ("ai", "e"), ("ei", "e"), ("au", "o"), ("q", "k"), ("w", "v"), ("ph", "f"), ("z", "s"), ("iy", "y"), ("ch", "c"), ("ye", "y"), ("i", "e"), ("u", "o"), ("a", ""), ("i", ""), ("e", ""), ("h", "")]


def habit(word, rng):
    """One such change, never in a short word and never to its first letter."""
    fits = [(x, y) for x, y in HABITS if len(word) > 3 and x in word[1:]]
    if not fits:
        return word
    x, y = rng.choice(fits)
    return word[0] + word[1:].replace(x, y, 1)


def load():
    path = HERE / "data/dataset.jsonl"
    rows = [json.loads(x) for x in path.read_text(encoding="utf8").splitlines()]
    return {s: [r for r in rows if r["split"] == s] for s in ("train", "validation", "test")}


def respell(rows, copies, seed=SEED):
    """Roman Urdu has no fixed spelling, so each training line is also written the way people type it."""
    rng, extra = random.Random(seed), []
    for r in rows:
        if r["lang"] != "roman":
            continue
        for _ in range(copies):
            words = [rng.choice(VARIANTS[w]) if w in VARIANTS and rng.random() < 0.6 else habit(w, rng) if rng.random() < 0.2 else w for w in normalise(r["text"]).split()]
            if " ".join(words) != normalise(r["text"]):
                extra.append({**r, "text": " ".join(words)})
    return extra


def scores(gold, guess, langs, labels):
    pick = lambda l: [i for i, x in enumerate(langs) if x == l]
    macro = lambda idx: float(f1_score([gold[i] for i in idx], [guess[i] for i in idx], labels=labels, average="macro", zero_division=0))
    return {"all": macro(range(len(gold))), **{l: macro(pick(l)) for l in ("en", "ur", "roman")}}


def passed(s):
    return s["all"] >= 0.90 and all(s[l] >= 0.85 for l in ("en", "ur", "roman"))


def choose_limit(prob, gold, labels, target=0.98):
    """The lowest confidence at which answers given on the VALIDATION set are right at least `target` of the time."""
    top, guess = prob.max(1), prob.argmax(1)
    right = np.array([labels[g] == x for g, x in zip(guess, gold)])
    for limit in np.arange(0.10, 0.96, 0.01):
        kept = top >= limit
        if kept.sum() and right[kept].mean() >= target:
            return round(float(limit), 2)
    return 0.95


def report(name, prob, rows, labels, limit):
    gold, langs = [r["intent"] for r in rows], [r["lang"] for r in rows]
    guess = [labels[i] for i in prob.argmax(1)]
    s, kept = scores(gold, guess, langs, labels), prob.max(1) >= limit
    right = np.array([a == b for a, b in zip(gold, guess)])
    print(f"{name}: macro F1 " + ", ".join(f"{k} {v:.3f}" for k, v in s.items()) + ("  PASS" if passed(s) else "  NOT PASSED"))
    print(f"  with the confidence limit {limit}: answers {kept.mean():.0%} of questions and {right[kept].mean():.1%} of those are right")
    wrong = [{"text": r["text"], "lang": r["lang"], "is": r["intent"], "guessed": g, "confidence": round(float(p), 2)} for r, g, p in zip(rows, guess, prob.max(1)) if g != r["intent"]]
    return {"macro_f1": {k: round(v, 4) for k, v in s.items()}, "passed": passed(s), "limit": limit, "answered": round(float(kept.mean()), 4), "right_when_answered": round(float(right[kept].mean()), 4),
            "labels": labels, "confusion_matrix": confusion_matrix(gold, guess, labels=labels).tolist(), "wrong": wrong}

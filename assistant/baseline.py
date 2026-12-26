"""The simple model: TF-IDF of letters and words with logistic regression.

Run:  python assistant/baseline.py           chooses settings on the validation set and saves the model
      python assistant/baseline.py --test    also scores the untouched test set
"""
import json, sys

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression

from common import HERE, SEED, choose_limit, load, report, respell, scores
from dataset import normalise

SETTINGS = {"letters": (2, 5), "copies": 3}


def features(train):
    # char_wb looks at pieces of each word, so "kiraya" and "kraya" share most of their pieces.
    letters = TfidfVectorizer(analyzer="char_wb", ngram_range=SETTINGS["letters"], sublinear_tf=True, preprocessor=normalise, min_df=2)
    return letters, letters.fit_transform([r["text"] for r in train])


def main():
    data = load()
    train = data["train"] + respell(data["train"], SETTINGS["copies"])
    letters, x = features(train)
    y, val = [r["intent"] for r in train], data["validation"]
    xv, best = letters.transform([r["text"] for r in val]), None
    for c in (3, 10, 30, 100):
        model = LogisticRegression(C=c, max_iter=3000, class_weight="balanced", random_state=SEED).fit(x, y)
        labels = list(model.classes_)
        prob = model.predict_proba(xv)
        s = scores([r["intent"] for r in val], [labels[i] for i in prob.argmax(1)], [r["lang"] for r in val], labels)
        print("C", c, {k: round(v, 3) for k, v in s.items()})
        if not best or s["all"] > best[0]:
            best = (s["all"], c, model, prob, labels)
    _, c, model, prob, labels = best
    limit = choose_limit(prob, [r["intent"] for r in val], labels)
    out = {"validation": report("validation", prob, val, labels, limit)}
    if "--test" in sys.argv:
        out["test"] = report("TEST", model.predict_proba(letters.transform([r["text"] for r in data["test"]])), data["test"], labels, limit)
    (HERE / "results").mkdir(exist_ok=True)
    (HERE / "results/baseline-python.json").write_text(json.dumps({"C": c, **SETTINGS, **out}, ensure_ascii=False, indent=1), encoding="utf8", newline="\n")
    # Whole numbers in one block keep the file small: weights are rounded to 1/1000.
    terms = sorted(letters.vocabulary_, key=letters.vocabulary_.get)
    weights = np.round(model.coef_ * 1000).astype(int)
    (HERE / "model").mkdir(exist_ok=True)
    (HERE / "model/baseline.json").write_text(json.dumps({"kind": "tfidf", "labels": labels, "limit": limit, "letters": SETTINGS["letters"], "terms": terms, "idf": [round(float(v), 4) for v in letters.idf_],
        "bias": [round(float(v), 4) for v in model.intercept_], "weights": [[int(v) for v in w] for w in weights.T]}, ensure_ascii=False, separators=(",", ":")), encoding="utf8", newline="\n")
    print("terms", len(terms), "file MB", round((HERE / "model/baseline.json").stat().st_size / 1e6, 2))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    main()

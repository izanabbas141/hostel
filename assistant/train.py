"""Fine-tunes intfloat/multilingual-e5-small to recognise what a question is about.

Run:  python assistant/train.py [--seed N] [--epochs N] [--out FOLDER]
Works on a free Google Colab GPU and, more slowly, on an ordinary CPU. The test set is never read here.
"""
import argparse, json, random, sys, time
from pathlib import Path

import numpy as np
import torch
from torch import nn
from transformers import AutoModel, AutoTokenizer

from common import HERE, SEED, choose_limit, load, report, respell, scores
from dataset import normalise

BASE, REVISION = "intfloat/multilingual-e5-small", "614241f622f53c4eeff9890bdc4f31cfecc418b3"  # MIT licence, checked 26 December 2026
MAX_TOKENS = 48


class Classifier(nn.Module):
    """The pretrained model, the average of its word vectors, and one linear layer."""

    def __init__(self, encoder, classes):
        super().__init__()
        self.encoder, self.drop, self.head = encoder, nn.Dropout(0.1), nn.Linear(encoder.config.hidden_size, classes)

    def forward(self, input_ids, attention_mask):
        hidden = self.encoder(input_ids=input_ids, attention_mask=attention_mask).last_hidden_state
        mask = attention_mask.unsqueeze(-1).to(hidden.dtype)
        return self.head(self.drop((hidden * mask).sum(1) / mask.sum(1).clamp(min=1)))


def encode(tokenizer, texts):
    # The model was pretrained with this prefix on questions.
    return tokenizer(["query: " + normalise(t) for t in texts], padding=True, truncation=True, max_length=MAX_TOKENS, return_tensors="pt")


@torch.no_grad()
def predict(model, tokenizer, texts, device="cpu", size=64):
    model.eval()
    out = []
    for i in range(0, len(texts), size):
        b = encode(tokenizer, texts[i:i + size]).to(device)
        out.append(torch.softmax(model(b["input_ids"], b["attention_mask"]).float(), -1).cpu().numpy())
    return np.concatenate(out)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--seed", type=int, default=SEED); a.add_argument("--epochs", type=int, default=12); a.add_argument("--batch", type=int, default=32)
    a.add_argument("--lr", type=float, default=5e-5); a.add_argument("--head-lr", type=float, default=2e-3); a.add_argument("--copies", type=int, default=1)
    a.add_argument("--smooth", type=float, default=0.1); a.add_argument("--out", default=str(HERE / "trained"))
    o = a.parse_args()
    random.seed(o.seed); np.random.seed(o.seed); torch.manual_seed(o.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    data, out = load(), Path(o.out)
    labels = sorted({r["intent"] for r in data["train"]})
    train, val = data["train"] + respell(data["train"], o.copies, o.seed), data["validation"]
    tokenizer = AutoTokenizer.from_pretrained(BASE, revision=REVISION)
    model = Classifier(AutoModel.from_pretrained(BASE, revision=REVISION), len(labels)).to(device)
    # The word list stays as it was: 1,300 examples are too few to change 250,000 words, and fixed words can be trimmed later.
    model.encoder.embeddings.word_embeddings.weight.requires_grad_(False)
    body = [p for n, p in model.encoder.named_parameters() if p.requires_grad]
    optimiser = torch.optim.AdamW([{"params": body, "lr": o.lr}, {"params": model.head.parameters(), "lr": o.head_lr}], weight_decay=0.01)
    steps = o.epochs * ((len(train) + o.batch - 1) // o.batch)
    schedule = torch.optim.lr_scheduler.LambdaLR(optimiser, lambda s: min((s + 1) / max(1, steps * 0.1), max(0.0, (steps - s) / max(1, steps * 0.9))))
    loss_of, order, best, started = nn.CrossEntropyLoss(label_smoothing=o.smooth), random.Random(o.seed), 0, time.time()
    gold, langs = [r["intent"] for r in val], [r["lang"] for r in val]
    print(f"{len(train)} examples on {device}", flush=True)
    for epoch in range(1, o.epochs + 1):
        model.train(); order.shuffle(train); total = 0.0
        for i in range(0, len(train), o.batch):
            part = train[i:i + o.batch]
            b = encode(tokenizer, [r["text"] for r in part]).to(device)
            loss = loss_of(model(b["input_ids"], b["attention_mask"]), torch.tensor([labels.index(r["intent"]) for r in part], device=device))
            optimiser.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(model.parameters(), 1.0); optimiser.step(); schedule.step()
            total += loss.item() * len(part)
        prob = predict(model, tokenizer, [r["text"] for r in val], device)
        s = scores(gold, [labels[i] for i in prob.argmax(1)], langs, labels)
        print(f"epoch {epoch}: loss {total / len(train):.3f}, validation " + ", ".join(f"{k} {v:.3f}" for k, v in s.items()) + f", {time.time() - started:.0f} s", flush=True)
        if s["all"] > best:  # keep the best epoch, judged on the validation set only
            best = s["all"]
            out.mkdir(parents=True, exist_ok=True)
            torch.save(model.state_dict(), out / "model.pt")
            limit = choose_limit(prob, gold, labels)
            (out / "settings.json").write_text(json.dumps({"base": BASE, "revision": REVISION, "labels": labels, "limit": limit, "max_tokens": MAX_TOKENS, "best_epoch": epoch, **vars(o),
                "torch": torch.__version__, "device": device, "validation": report("best so far", prob, val, labels, limit)}, ensure_ascii=False, indent=1), encoding="utf8", newline="\n")
    tokenizer.save_pretrained(out / "tokenizer")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    main()

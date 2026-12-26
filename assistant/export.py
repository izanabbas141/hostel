"""Makes the small file the hostel server runs: words that cannot occur are left out, and numbers are stored in 8 bits.

Run:  python assistant/export.py --from FOLDER_FROM_TRAINING
Writes assistant/model/meaning.onnx, words.json and check.json. The test set is not read here.
"""
import argparse, json, re, sys, tempfile
from pathlib import Path

import numpy as np
import torch
from torch import nn
from transformers import AutoConfig, AutoModel, AutoTokenizer

from common import HERE, choose_limit, load, report
from dataset import normalise
from train import Classifier, encode, predict


class Ready(nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, input_ids, attention_mask):
        return self.model(input_ids, attention_mask)


def main():
    a = argparse.ArgumentParser(); a.add_argument("--from", dest="source", default=str(HERE / "trained")); a.add_argument("--out", default=str(HERE / "model"))
    o = a.parse_args(); source, out = Path(o.source), Path(o.out)
    settings = json.loads((source / "settings.json").read_text(encoding="utf8"))
    tokenizer = AutoTokenizer.from_pretrained(source / "tokenizer")
    config = AutoConfig.from_pretrained(settings["base"], revision=settings["revision"]); config._attn_implementation = "eager"
    model = Classifier(AutoModel.from_config(config), len(settings["labels"]))
    model.load_state_dict(torch.load(source / "model.pt", map_location="cpu")); model.eval()
    val = load()["validation"]
    texts = [r["text"] for r in val]
    before = predict(model, tokenizer, texts)

    # After normalise() a text has only small Latin letters, digits and Urdu letters. Every other word piece is unreachable.
    spec = json.loads(tokenizer.backend_tokenizer.to_str())["model"]
    assert spec["type"] == "Unigram"
    allowed = re.compile("^[\u2581a-z0-9\u0621-\u06ff]+$")
    gone = re.compile("[\u064a\u0649\u0643\u0647\u0640\u064b-\u0652\u0670\u0600-\u0620\u066a-\u066d\u06d4\u06d6-\u06ed\u06fd\u06fe]")
    special = [tokenizer.bos_token_id, tokenizer.pad_token_id, tokenizer.eos_token_id, tokenizer.unk_token_id]
    keep = special + [i for i, (p, _) in enumerate(spec["vocab"]) if i not in special and (allowed.match(p) and not gone.search(p) or p == ":")]
    old = model.encoder.embeddings.word_embeddings
    small = nn.Embedding(len(keep), old.embedding_dim, padding_idx=1); small.weight.data = old.weight.data[keep].clone()
    model.encoder.embeddings.word_embeddings = small
    new = {o_: n for n, o_ in enumerate(keep)}
    lowest = min(s for _, s in spec["vocab"])
    words = {"labels": settings["labels"], "max_tokens": settings["max_tokens"], "start": 0, "pad": 1, "end": 2, "unknown": 3, "unknown_score": round(lowest - 10, 4), "pieces": [spec["vocab"][i][0] for i in keep], "scores": [round(spec["vocab"][i][1], 4) for i in keep]}

    def smaller(texts):
        b = encode(tokenizer, texts)
        return torch.tensor([[new.get(int(i), 3) for i in row] for row in b["input_ids"]]), b["attention_mask"]

    ids, mask = smaller(texts[:4])
    with tempfile.TemporaryDirectory() as t:
        full = Path(t) / "full.onnx"
        torch.onnx.export(Ready(model), (ids, mask), str(full), input_names=["input_ids", "attention_mask"], output_names=["scores"], dynamic_axes={"input_ids": {0: "n", 1: "t"}, "attention_mask": {0: "n", 1: "t"}, "scores": {0: "n"}}, opset_version=17, dynamo=False)
        from onnxruntime.quantization import QuantType, quantize_dynamic
        out.mkdir(parents=True, exist_ok=True)
        quantize_dynamic(str(full), str(out / "meaning.onnx"), weight_type=QuantType.QInt8, per_channel=True, op_types_to_quantize=["MatMul", "Gather", "Gemm"])
    import onnxruntime as ort
    run = ort.InferenceSession(str(out / "meaning.onnx"), providers=["CPUExecutionProvider"])

    def after(texts):
        rows = []
        for t in texts:  # one at a time, as the server does
            i, m = smaller([t]); x = run.run(None, {"input_ids": i.numpy(), "attention_mask": m.numpy()})[0][0]
            e = np.exp(x - x.max()); rows.append(e / e.sum())
        return np.array(rows)

    small_prob = after(texts)
    gold = [r["intent"] for r in val]
    words["limit"] = choose_limit(small_prob, gold, settings["labels"])
    print("largest difference in confidence after making it small:", round(float(np.abs(before - small_prob).max()), 3), "| same answer:", f"{(before.argmax(1) == small_prob.argmax(1)).mean():.1%}")
    report("validation, full size", before, val, settings["labels"], settings["limit"])
    report("validation, 8 bit", small_prob, val, settings["labels"], words["limit"])
    (out / "words.json").write_text(json.dumps(words, ensure_ascii=False, separators=(",", ":")), encoding="utf8", newline="\n")
    # The server's own code must cut every text into the same pieces. A test reads this file.
    every = [r["text"] for rows in load().values() for r in rows]
    check = [{"text": t, "ids": smaller([t])[0][0].tolist()} for t in every[::7] + ["cafe 12,500 روپے؟", "🙂 ok", "x" * 300]]
    (out / "check.json").write_text(json.dumps(check, ensure_ascii=False, separators=(",", ":")), encoding="utf8", newline="\n")
    print("word pieces kept", len(keep), "of", len(spec["vocab"]), "| file MB", round((out / "meaning.onnx").stat().st_size / 1e6, 1))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    main()

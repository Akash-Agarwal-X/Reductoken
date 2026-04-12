from flask import Flask, request, jsonify
from sentence_transformers import SentenceTransformer, CrossEncoder

app = Flask(__name__)
embedder = SentenceTransformer("all-MiniLM-L6-v2")
reranker = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")

@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "model": "all-MiniLM-L6-v2", "reranker": "ms-marco-MiniLM-L-6-v2", "dim": 384}), 200

@app.route("/embed", methods=["POST"])
def embed():
    data = request.get_json()
    text = data.get("text", "")
    if not text:
        return jsonify({"error": "text required"}), 400
    vector = embedder.encode(text).tolist()
    return jsonify({"vector": vector})

@app.route("/embed_batch", methods=["POST"])
def embed_batch():
    data = request.get_json()
    texts = data.get("texts", [])
    if not texts:
        return jsonify({"error": "texts array required"}), 400
    vectors = embedder.encode(texts).tolist()
    return jsonify({"vectors": vectors})

@app.route("/rerank", methods=["POST"])
def rerank():
    data = request.get_json()
    query = data.get("query", "")
    candidates = data.get("candidates", [])
    if not query or not candidates:
        return jsonify({"error": "query and candidates required"}), 400
    pairs = [[query, c] for c in candidates]
    scores = reranker.predict(pairs).tolist()
    # Return sorted indices + scores
    ranked = sorted(enumerate(scores), key=lambda x: x[1], reverse=True)
    return jsonify({
        "scores": scores,
        "ranked": [{"index": idx, "score": score} for idx, score in ranked]
    })

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8001)

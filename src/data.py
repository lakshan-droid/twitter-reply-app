#!/usr/bin/env python3
"""
viral_patterns.py - Echo (Xreply) viral pattern finder for AI + Crypto-AI posts on X.
Zero dependencies (Python 3.8+ standard library only).

USAGE (run from the repo root, where your .env lives):
  python3 viral_patterns.py                        # last 7 days via search/recent
  python3 viral_patterns.py --archive --days 730   # 2 years via search/all (needs Pro/Enterprise full-archive access)
  python3 viral_patterns.py --max 3000             # cap total tweets read (cost control)
  python3 viral_patterns.py --input out/raw.json   # re-analyse saved data, no API calls, no cost

OUTPUT (in ./out/):
  raw.json     every tweet + author, so you can re-run the analysis for free
  tweets.csv   one row per tweet with all computed parameters (open in Sheets/Excel)
  report.md    the pattern report: topics, formats, hooks, hours, follower tiers, top accounts
"""

import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

# ---------------------------------------------------------------- config
COST_PER_READ = 0.005  # same figure Echo uses for read spend
OUT_DIR = "out"

# Topic map: keyword (lowercase) -> topic. A tweet can match several topics.
TOPICS = {
    "AI": {
        "Model launches & benchmarks": ["gpt-5", "gpt5", "gemini", "claude", "grok", "llama", "benchmark", "sota", "new model", "o3", "o4", "opus", "sonnet"],
        "AI coding / vibe coding": ["vibe coding", "vibecoding", "claude code", "cursor", "codex", "copilot", "windsurf", "coding agent"],
        "AI agents": ["ai agent", "agents", "agentic", "computer use", "browser agent", "mcp"],
        "AI video & image gen": ["sora", "veo", "midjourney", "ai video", "image model", "nano banana", "runway", "kling", "ghibli"],
        "AI & jobs": ["layoff", "jobs", "replace", "unemploy", "junior dev", "hiring"],
        "AI drama & companies": ["lawsuit", "openai", "anthropic", "xai", "deepmind", "meta ai", "fired", "resign", "leak"],
        "Open-source & China models": ["open source", "open-source", "deepseek", "qwen", "kimi", "mistral", "open weights"],
        "AI safety & ethics": ["safety", "alignment", "deepfake", "risk", "regulation", "ethics"],
        "AGI & predictions": ["agi", "superintelligence", "asi", "by 2027", "by 2030"],
        "Compute & chips": ["nvidia", "gpu", "datacenter", "data center", "compute", "h100", "b200", "tpu"],
        "Funding & valuations": ["raised", "valuation", "series a", "series b", "funding", "billion"],
        "Uncensored / private AI": ["uncensored", "private ai", "local llm", "run locally", "privacy", "venice"],
        "Builders & revenue proof": ["mrr", "arr", "i built", "we built", "shipped", "launched my"],
        "Robots & humanoids": ["robot", "humanoid", "optimus", "figure 0"],
    },
    "Crypto-AI": {
        "AI agent tokens": ["virtuals", "$virtual", "ai16z", "elizaos", "aixbt", "agent token"],
        "Agent payments (x402)": ["x402", "agent payment", "agents pay", "agentic payment", "onchain agent"],
        "Decentralized AI infra": ["bittensor", "$tao", "subnet", "decentralized ai", "deai"],
        "DeFAI / AI trading": ["defai", "ai trading", "trading agent", "yield agent"],
        "AI memecoins": ["memecoin", "goat", "truth_terminal", "pump.fun", "fartcoin"],
        "AI prediction markets": ["prediction market", "polymarket", "kalshi", "forecast"],
        "Compute DePIN": ["depin", "render", "aethir", "io.net", "akash"],
    },
}

# Search queries (kept under 512 chars for search/recent).
QUERIES = [
    ("AI", '("vibe coding" OR "claude code" OR cursor OR codex OR "ai agent" OR agentic) -is:retweet -is:reply lang:en'),
    ("AI", '(gpt-5 OR gemini OR claude OR grok OR deepseek OR qwen OR "new model" OR benchmark) -is:retweet -is:reply lang:en'),
    ("AI", '(sora OR veo OR "ai video" OR agi OR "ai jobs" OR layoffs OR "uncensored ai" OR "open source ai") -is:retweet -is:reply lang:en'),
    ("Crypto-AI", '(x402 OR bittensor OR virtuals OR ai16z OR elizaos OR aixbt OR defai OR "ai agents" crypto) -is:retweet -is:reply lang:en'),
    ("Crypto-AI", '("decentralized ai" OR depin OR "ai token" OR "agent token" OR "onchain agent") -is:retweet -is:reply lang:en'),
    ("Watchlist", "(from:elonmusk OR from:sama OR from:karpathy OR from:demishassabis OR from:levelsio OR from:rauchg OR from:VitalikButerin OR from:cz_binance OR from:VeniceAI OR from:genspark_ai OR from:ehartford) -is:retweet -is:reply"),
]


# ---------------------------------------------------------------- env
def load_env(path=".env"):
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    candidates = [
        path,
        os.path.join(repo_root, ".env"),
        os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"),
    ]
    for env_path in candidates:
        if not os.path.exists(env_path):
            continue
        with open(env_path, encoding="utf-8") as f:
            for line in f:
                m = re.match(r"^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$", line)
                if m and m.group(1) not in os.environ:
                    os.environ[m.group(1)] = m.group(2).strip("\"'")
        return


# ---------------------------------------------------------------- X API
def x_get(url, token):
    for _ in range(5):
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                return json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 429:
                reset = int(e.headers.get("x-rate-limit-reset", "0") or 0)
                wait = max(5, reset - int(time.time()) + 1)
                print(f"  rate limited, waiting {wait}s...")
                time.sleep(wait)
                continue
            body = e.read().decode("utf-8", "replace")[:400]
            raise RuntimeError(f"X API {e.code}: {body}")
    raise RuntimeError("X API: too many rate-limit retries")


def collect(token, archive, days, max_total):
    endpoint = "https://api.x.com/2/tweets/search/all" if archive else "https://api.x.com/2/tweets/search/recent"
    page_size = 500 if archive else 100
    span = min(days, 3650 if archive else 7)
    start = (datetime.now(timezone.utc) - timedelta(days=span) + timedelta(minutes=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    per_query = -(-max_total // len(QUERIES))  # ceil

    tweets, users, reads = {}, {}, 0
    for domain, q in QUERIES:
        print(f"\n[{domain}] {q[:80]}...")
        nxt, got = None, 0
        while True:
            params = {
                "query": q,
                "max_results": str(max(10, min(page_size, per_query - got))),
                "start_time": start,
                "tweet.fields": "created_at,public_metrics,entities,attachments,lang,author_id,note_tweet,conversation_id",
                "expansions": "author_id,attachments.media_keys",
                "user.fields": "public_metrics,verified,verified_type,created_at,description",
                "media.fields": "type",
            }
            if archive:
                params["sort_order"] = "relevancy"
            if nxt:
                params["next_token"] = nxt
            body = x_get(f"{endpoint}?{urllib.parse.urlencode(params)}", token)

            includes = body.get("includes", {})
            media = {m["media_key"]: m.get("type") for m in includes.get("media", [])}
            for u in includes.get("users", []):
                users[u["id"]] = u
            for t in body.get("data", []):
                t["_domain"] = tweets.get(t["id"], {}).get("_domain", domain)
                keys = (t.get("attachments") or {}).get("media_keys", [])
                t["_mediaTypes"] = [media[k] for k in keys if media.get(k)]
                tweets[t["id"]] = t

            n = len(body.get("data", []))
            got += n
            reads += n
            nxt = body.get("meta", {}).get("next_token")
            print(f"  +{n} (query total {got}, all reads {reads}, ~${reads * COST_PER_READ:.2f})")
            if archive:
                time.sleep(1.1)  # full-archive: 1 request/second limit
            if not (nxt and got < per_query and reads < max_total):
                break
        if reads >= max_total:
            break

    return {
        "tweets": list(tweets.values()),
        "users": users,
        "reads": reads,
        "collectedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "archive": archive,
        "days": days,
    }


# ---------------------------------------------------------------- feature extraction
def parse_time(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def hook_type(text):
    first = text.split("\n")[0].strip().lower()
    if re.match(r"^(breaking|just in|🚨|new:|announcing|introducing|today we|we('| a)re (launching|releasing))", first):
        return "Breaking / launch"
    if re.match(r"^i (built|made|shipped|launched|created)|^we (built|made|shipped)", first):
        return "I built..."
    if first.endswith("?") or re.match(r"^(why|how|what|who|is |are |can |should )", first):
        return "Question"
    if re.search(r"\d", first) and re.search(r"(%|\$|x\b|\d{2,}|k\b|m\b|b\b)", first):
        return "Number / stat"
    if re.search(r"(unpopular opinion|hot take|nobody is talking|everyone is wrong|overrated|is dead|is over|stop )", first):
        return "Contrarian"
    if re.search(r"(will |by 20\d\d|prediction|in \d+ (months|years))", first):
        return "Prediction"
    if re.search(r"(lol|lmao|😂|💀|😭)", first):
        return "Humor / meme"
    return "Statement"


def post_format(t):
    m = t.get("_mediaTypes", [])
    if "video" in m or "animated_gif" in m:
        return "Video/GIF"
    if "photo" in m:
        return "Multi-image" if len(m) > 1 else "Image"
    urls = (t.get("entities") or {}).get("urls", [])
    if any(re.search(r"(x|twitter)\.com/.*/status", u.get("expanded_url", "") or "") for u in urls):
        return "Quote tweet"
    if t.get("note_tweet"):
        return "Long post"
    return "Text only"


def tier(f):
    if f >= 1_000_000: return "1M+"
    if f >= 100_000: return "100K-1M"
    if f >= 10_000: return "10K-100K"
    if f >= 1_000: return "1K-10K"
    return "<1K"


def topics_for(text, domain):
    lower = text.lower()
    found = [f"{dom}: {topic}" for dom, tmap in TOPICS.items() for topic, words in tmap.items() if any(w in lower for w in words)]
    return found or [f"{'Other' if domain == 'Watchlist' else domain}: Other"]


def weighted(pm):
    # X's published Phoenix weights (like = 0.5). Bookmark weight (2) is our assumption; X hasn't published it.
    return (0.5 * pm.get("like_count", 0) + 1 * pm.get("retweet_count", 0)
            + 5 * (pm.get("reply_count", 0) + pm.get("quote_count", 0)) + 2 * pm.get("bookmark_count", 0))


def percentile_fn(values):
    s = sorted(values)
    n = len(s)
    import bisect
    return lambda v: (bisect.bisect_right(s, v) / n) if n else 0


def enrich(raw):
    collected = parse_time(raw["collectedAt"])
    ist = timezone(timedelta(hours=5, minutes=30))
    rows = []
    for t in raw["tweets"]:
        u = raw["users"].get(t.get("author_id"), {"username": "?", "public_metrics": {"followers_count": 0}})
        pm = t.get("public_metrics", {})
        text = (t.get("note_tweet") or {}).get("text") or t.get("text", "")
        followers = (u.get("public_metrics") or {}).get("followers_count", 0)
        created = parse_time(t["created_at"])
        age_min = max(1.0, (collected - created).total_seconds() / 60)
        w = weighted(pm)
        views = pm.get("impression_count", 0) or 0
        likes = pm.get("like_count", 0)
        ents = t.get("entities") or {}
        rows.append({
            "id": t["id"],
            "url": f"https://x.com/{u.get('username', '?')}/status/{t['id']}",
            "author": u.get("username", "?"),
            "followers": followers,
            "tier": tier(followers),
            "verified": (u.get("verified_type") or "yes") if u.get("verified") else "no",
            "domain": t.get("_domain", ""),
            "topics": topics_for(text, t.get("_domain", "")),
            "created_at": t["created_at"],
            "month": t["created_at"][:7],
            "day": created.strftime("%a"),
            "hour_utc": created.hour,
            "hour_ist": created.astimezone(ist).hour,
            "format": post_format(t),
            "hook": hook_type(text),
            "length": "Short (<100)" if len(text) < 100 else "Medium (100-280)" if len(text) < 280 else "Long (280+)",
            "has_link": "yes" if any(not re.search(r"(x|twitter)\.com", x.get("expanded_url", "") or "") for x in ents.get("urls", [])) else "no",
            "cashtags": len(ents.get("cashtags", [])),
            "hashtags": len(ents.get("hashtags", [])),
            "views": views, "likes": likes,
            "reposts": pm.get("retweet_count", 0), "replies": pm.get("reply_count", 0),
            "quotes": pm.get("quote_count", 0), "bookmarks": pm.get("bookmark_count", 0),
            "weighted": w,
            "reach_ratio": views / followers if followers else 0,
            "conversation_ratio": (pm.get("reply_count", 0) + pm.get("quote_count", 0)) / likes if likes else 0,
            "eng_per_1k_followers": w / followers * 1000 if followers else 0,
            "velocity_per_min": w / age_min,
            "text": re.sub(r"\s+", " ", text)[:280],
        })

    if not rows:
        return rows
    # Virality score 0-100: percentile blend inside this dataset.
    pW = percentile_fn([r["weighted"] for r in rows])
    pE = percentile_fn([r["eng_per_1k_followers"] for r in rows])
    pR = percentile_fn([r["reach_ratio"] for r in rows])
    pC = percentile_fn([r["conversation_ratio"] for r in rows])
    for r in rows:
        r["score"] = round(100 * (0.4 * pW(r["weighted"]) + 0.25 * pE(r["eng_per_1k_followers"])
                                  + 0.2 * pR(r["reach_ratio"]) + 0.15 * pC(r["conversation_ratio"])))
    # Viral = top 10% by score, OR 1M+ views, OR breakout (small account, views 10x+ followers, 50K+ views)
    scores = sorted((r["score"] for r in rows), reverse=True)
    cut = scores[min(len(scores) - 1, len(scores) // 10)]
    for r in rows:
        r["breakout"] = r["followers"] < 50_000 and r["reach_ratio"] >= 10 and r["views"] >= 50_000
        r["viral"] = r["score"] >= cut or r["views"] >= 1_000_000 or r["breakout"]
    return rows


# ---------------------------------------------------------------- analysis
def median(a):
    if not a:
        return 0
    s = sorted(a)
    return s[len(s) // 2]


def fmt(n):
    if n >= 1e6: return f"{n / 1e6:.1f}M"
    if n >= 1e3: return f"{n / 1e3:.1f}K"
    return str(round(n))


def lift(rows, key):
    """Lift = how much more common a value is among viral posts than among all posts. >1.0 = helps."""
    n_viral = sum(1 for r in rows if r["viral"])
    counts = {}
    for r in rows:
        vals = r[key] if isinstance(r[key], list) else [r[key]]
        for v in vals:
            c = counts.setdefault(v, {"all": 0, "viral": 0, "views": []})
            c["all"] += 1
            c["viral"] += 1 if r["viral"] else 0
            c["views"].append(r["views"])
    out = []
    for v, c in counts.items():
        if c["all"] < 5:
            continue
        out.append({
            "value": str(v), "posts": c["all"], "viral": c["viral"],
            "viralRate": c["viral"] / c["all"],
            "lift": (c["viral"] / n_viral) / (c["all"] / len(rows)) if n_viral else 0,
            "medianViews": median(c["views"]),
        })
    return sorted(out, key=lambda x: -x["lift"])


def table(title, data):
    s = f"\n### {title}\n\n| Value | Posts | Viral | Viral rate | Lift | Median views |\n|---|---|---|---|---|---|\n"
    for d in data:
        mark = "🔥" if d["lift"] >= 1.3 else "🔻" if d["lift"] <= 0.7 else ""
        s += f"| {d['value']} | {d['posts']} | {d['viral']} | {d['viralRate'] * 100:.0f}% | {d['lift']:.2f}x {mark} | {fmt(d['medianViews'])} |\n"
    return s


def report(rows, raw):
    viral = [r for r in rows if r["viral"]]
    by_author = {}
    for r in rows:
        a = by_author.setdefault(r["author"], {"author": r["author"], "followers": r["followers"], "posts": 0, "viral": 0, "views": 0})
        a["posts"] += 1
        a["viral"] += 1 if r["viral"] else 0
        a["views"] += r["views"]
    top_authors = sorted((a for a in by_author.values() if a["viral"]), key=lambda a: (-a["viral"], -a["views"]))[:30]
    rising = sorted((a for a in by_author.values() if a["followers"] < 50_000 and a["viral"]), key=lambda a: -a["viral"])[:20]
    months = sorted({r["month"] for r in rows})

    s = "# Viral Pattern Report — AI & Crypto-AI on X\n\n"
    s += (f"Generated {raw['collectedAt']} · {'full-archive' if raw.get('archive') else 'recent (7-day)'} search · "
          f"{raw.get('days')} days · {len(rows)} posts · {len(viral)} viral · ~${raw.get('reads', 0) * COST_PER_READ:.2f} read cost\n\n")
    s += '**How to read "Lift":** 2.0x means that value shows up twice as often in viral posts as in all posts (it helps). Under 1.0x means it hurts. 🔥 = strong positive, 🔻 = negative.\n'
    s += "\n**Viral** = top 10% by virality score, OR 1M+ views, OR a breakout (account under 50K followers with views 10x+ its followers and 50K+ views).\n"

    s += "\n## 1. Topics\n" + table("Topics (AI + Crypto-AI)", lift(rows, "topics"))
    if len(months) > 1:
        s += f"\n### Topic trend by month (viral posts)\n\n| Topic | {' | '.join(months)} |\n|---|{'|'.join('---' for _ in months)}|\n"
        for t in [x["value"] for x in lift(rows, "topics")[:15]]:
            s += f"| {t} | " + " | ".join(str(sum(1 for r in viral if r["month"] == m and t in r["topics"])) for m in months) + " |\n"

    s += "\n## 2. Content parameters\n"
    s += table("Format", lift(rows, "format"))
    s += table("Hook (first line)", lift(rows, "hook"))
    s += table("Length", lift(rows, "length"))
    s += table("External link in post", lift(rows, "has_link"))
    cash_rows = [{**r, "cash": "0" if r["cashtags"] == 0 else "1-2" if r["cashtags"] <= 2 else "3+"} for r in rows]
    s += table("Cashtags ($) used", lift(cash_rows, "cash"))

    s += "\n## 3. Account parameters\n"
    s += table("Follower tier", lift(rows, "tier"))
    s += table("Verified", lift(rows, "verified"))
    s += "\n### Top 30 accounts by viral posts\n\n| Account | Followers | Posts | Viral | Total views |\n|---|---|---|---|---|\n"
    for a in top_authors:
        s += f"| @{a['author']} | {fmt(a['followers'])} | {a['posts']} | {a['viral']} | {fmt(a['views'])} |\n"
    s += "\n### Rising accounts (<50K followers with viral posts)\n\n| Account | Followers | Viral posts |\n|---|---|---|\n"
    for a in rising:
        s += f"| @{a['author']} | {fmt(a['followers'])} | {a['viral']} |\n"

    s += "\n## 4. Timing parameters\n"
    s += table("Hour posted (IST)", sorted(lift(rows, "hour_ist"), key=lambda d: int(d["value"])))
    s += table("Day of week (UTC)", lift(rows, "day"))

    s += "\n## 5. Engagement signals (viral vs. all, medians)\n\n| Signal | Viral posts | All posts |\n|---|---|---|\n"
    for k in ["views", "likes", "replies", "quotes", "reposts", "bookmarks", "reach_ratio", "conversation_ratio"]:
        mv, ma = median([r[k] for r in viral]), median([r[k] for r in rows])
        s += f"| {k} | {f'{mv:.2f}' if 'ratio' in k else fmt(mv)} | {f'{ma:.2f}' if 'ratio' in k else fmt(ma)} |\n"

    s += "\n## 6. Top 25 viral posts\n\n| Score | Views | Author | Topic | Format | Hook | Post |\n|---|---|---|---|---|---|---|\n"
    for r in sorted(viral, key=lambda r: (-r["score"], -r["views"]))[:25]:
        snippet = r["text"][:60].replace("|", "/")
        s += f"| {r['score']} | {fmt(r['views'])} | @{r['author']} | {r['topics'][0]} | {r['format']} | {r['hook']} | [{snippet}…]({r['url']}) |\n"
    return s


CSV_COLS = ["score", "viral", "breakout", "url", "author", "followers", "tier", "verified", "domain", "topics",
            "created_at", "month", "day", "hour_utc", "hour_ist", "format", "hook", "length", "has_link", "cashtags",
            "hashtags", "views", "likes", "reposts", "replies", "quotes", "bookmarks", "weighted", "reach_ratio",
            "conversation_ratio", "eng_per_1k_followers", "text"]


def write_csv(rows, path):
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(CSV_COLS)
        for r in rows:
            out = []
            for c in CSV_COLS:
                v = r[c]
                if isinstance(v, list): v = "; ".join(v)
                elif isinstance(v, float): v = round(v, 3)
                out.append(v)
            w.writerow(out)


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description="Find viral patterns in AI & Crypto-AI posts on X.")
    ap.add_argument("--archive", action="store_true", help="use full-archive search (Pro/Enterprise access)")
    ap.add_argument("--days", type=int, default=None, help="days to look back (default 7, or 730 with --archive)")
    ap.add_argument("--max", type=int, default=None, help="max tweets to read (default 2000, or 5000 with --archive)")
    ap.add_argument("--input", default=None, help="re-analyse a saved raw.json instead of calling the API")
    ap.add_argument("--token", default=None, help="X API Bearer Token (defaults to X_API_BEARER_TOKEN in .env)")
    a = ap.parse_args()
    days = a.days or (730 if a.archive else 7)
    max_total = a.max or (5000 if a.archive else 2000)

    os.makedirs(OUT_DIR, exist_ok=True)
    if a.input:
        with open(a.input, encoding="utf-8") as f:
            raw = json.load(f)
        print(f"Loaded {len(raw['tweets'])} tweets from {a.input} (no API calls).")
    else:
        load_env()
        token = (
            a.token
            or os.environ.get("X_API_BEARER_TOKEN")
            or os.environ.get("TWITTER_BEARER_TOKEN")
            or os.environ.get("BEARER_TOKEN")
        )
        if not token:
            sys.exit("Error: X_API_BEARER_TOKEN not found in .env or environment.")
        mode = "FULL ARCHIVE (search/all)" if a.archive else "RECENT (search/recent, max 7 days)"
        print(f"Mode: {mode} · {days} days · cap {max_total} tweets (~${max_total * COST_PER_READ:.2f} max)")
        raw = collect(token, a.archive, days, max_total)
        with open(os.path.join(OUT_DIR, "raw.json"), "w", encoding="utf-8") as f:
            json.dump(raw, f)

    rows = enrich(raw)
    write_csv(rows, os.path.join(OUT_DIR, "tweets.csv"))
    with open(os.path.join(OUT_DIR, "report.md"), "w", encoding="utf-8") as f:
        f.write(report(rows, raw))
    print(f"\nDone: {len(rows)} posts, {sum(1 for r in rows if r['viral'])} viral.")
    print(f"  {OUT_DIR}/report.md   pattern report\n  {OUT_DIR}/tweets.csv   every post with parameters\n"
          f"  {OUT_DIR}/raw.json     raw data (re-run with --input {OUT_DIR}/raw.json for free)")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as e:
        sys.exit(f"\nError: {e}")
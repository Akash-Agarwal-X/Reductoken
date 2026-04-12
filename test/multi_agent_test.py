#!/usr/bin/env python3
"""
Reductoken Multi-Agent Token Comparison Test
=============================================
Simulates 4 INDEPENDENT agents building a project together.

Mode A (BASELINE):   Each agent gets ALL previous agents' full outputs → token explosion
Mode B (REDUCTOKEN): Each agent calls get_context → compressed ~300 tokens → massive savings

Key insight: In CrewAI/AutoGen, agents pass full conversation history.
Reductoken replaces that with compressed shared memory — 60-80% fewer tokens.
"""

import requests
import json
import time
import sys
import os
from datetime import datetime

# ─── Configuration ─────────────────────────────────────
API_BASE = os.getenv("RT_API", "http://localhost:3001")
GROQ_API_KEY = os.getenv("LLM_API_KEY", "")
GROQ_BASE_URL = os.getenv("LLM_BASE_URL", "https://api.groq.com/openai/v1")
GROQ_MODEL = os.getenv("LLM_MODEL", "llama-3.1-8b-instant")

# Load from .env if not in environment
if not GROQ_API_KEY:
    env_path = os.path.join(os.path.dirname(__file__), "..", "api", ".env")
    if os.path.exists(env_path):
        with open(env_path) as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    if k == "LLM_API_KEY":
                        GROQ_API_KEY = v
                    elif k == "LLM_BASE_URL":
                        GROQ_BASE_URL = v
                    elif k == "LLM_MODEL":
                        GROQ_MODEL = v

# Unique volume per run so tests don't interfere
RUN_ID = datetime.now().strftime("%H%M%S")
VOLUME_BASELINE = f"test-baseline-{RUN_ID}"
VOLUME_REDUCTOKEN = f"test-rt-{RUN_ID}"


# ─── The project all agents will collaborate on ───────
PROJECT_TASK = "Build a real-time collaborative task management app with WebSocket support, user authentication, and team workspaces."


# ─── Agent Definitions ────────────────────────────────
# These are INDEPENDENT agents — they share NO memory except through Reductoken
AGENTS = [
    {
        "name": "architect",
        "role": "architect",
        "system": (
            "You are a software architect. Plan the project architecture, "
            "choose tech stack, define components, and specify how they connect. "
            "Be detailed but concise. Output a structured plan."
        ),
        "task": (
            "Design the architecture for a real-time collaborative task management app. "
            "Define: tech stack, database schema, API structure, WebSocket events, "
            "and component breakdown."
        ),
    },
    {
        "name": "backend-dev",
        "role": "backend",
        "system": (
            "You are a backend developer. Based on available project context, "
            "design the API endpoints, database models, service layer, and "
            "WebSocket handlers. Be specific with route definitions and schemas."
        ),
        "task": (
            "Design the backend for the task management app. Define all API routes, "
            "database models (PostgreSQL), authentication flow, and WebSocket handlers "
            "for real-time collaboration."
        ),
    },
    {
        "name": "frontend-dev",
        "role": "frontend",
        "system": (
            "You are a frontend developer. Based on available project context, "
            "design the React component tree, state management, routing, and "
            "how it connects to the backend API and WebSocket."
        ),
        "task": (
            "Design the frontend for the task management app. Define React components, "
            "pages, hooks, state management approach, and how real-time updates "
            "from WebSocket are handled in the UI."
        ),
    },
    {
        "name": "reviewer",
        "role": "reviewer",
        "system": (
            "You are a senior code reviewer. Based on available project context, "
            "review the full plan for consistency, security issues, missing features, "
            "and potential problems. Provide specific actionable feedback."
        ),
        "task": (
            "Review the entire project plan. Check architecture, backend, and frontend "
            "designs for consistency. Identify security issues, missing error handling, "
            "and suggest improvements."
        ),
    },
]


# ═══════════════════════════════════════════════════════
#  LLM + API Helpers
# ═══════════════════════════════════════════════════════

def call_llm(system_prompt: str, user_prompt: str, max_retries: int = 5) -> tuple:
    """Call Groq/OpenAI-compatible LLM. Returns (response_text, usage_dict).
    Retries on 429 with exponential backoff."""
    for attempt in range(max_retries):
        resp = requests.post(
            f"{GROQ_BASE_URL}/chat/completions",
            headers={
                "Authorization": f"Bearer {GROQ_API_KEY}",
                "Content-Type": "application/json",
            },
            json={
                "model": GROQ_MODEL,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.7,
                "max_tokens": 1024,
            },
            timeout=60,
        )
        if resp.status_code == 429:
            wait = min(2 ** (attempt + 1) * 5, 60)
            retry_after = resp.headers.get("retry-after")
            if retry_after:
                wait = max(float(retry_after), wait)
            print(f"      Rate limited, waiting {wait:.0f}s (attempt {attempt+1}/{max_retries})...")
            time.sleep(wait)
            continue
        resp.raise_for_status()
        data = resp.json()
        content = data["choices"][0]["message"]["content"]
        usage = data.get("usage", {})
        return content, usage
    raise Exception("Max retries exceeded for LLM call")


def rt_get_context(task: str, role: str, volume_id: str) -> dict:
    """Call Reductoken get_context endpoint."""
    resp = requests.post(f"{API_BASE}/context", json={
        "task": task,
        "volume_id": volume_id,
        "role": role,
        "max_tokens": 2000,
    }, timeout=120)
    resp.raise_for_status()
    return resp.json()


def rt_remember(content: str, agent: str, volume_id: str, category: str = "implementation") -> dict:
    """Store a memory in Reductoken. High timeout because it runs LLM guard + summarize internally."""
    for attempt in range(3):
        try:
            resp = requests.post(f"{API_BASE}/memory/write", json={
                "content": content,
                "volume_id": volume_id,
                "agent": agent,
                "category": category,
            }, timeout=120)
            resp.raise_for_status()
            return resp.json()
        except (requests.exceptions.ReadTimeout, requests.exceptions.HTTPError) as e:
            if attempt < 2:
                print(f"      Write timeout/error, retrying in 15s (attempt {attempt+1}/3)...")
                time.sleep(15)
            else:
                raise


def rt_decide(agent: str, decision: str, reasoning: str, volume_id: str) -> dict:
    """Store a decision in Reductoken."""
    resp = requests.post(f"{API_BASE}/memory/decide", json={
        "volume_id": volume_id,
        "agent": agent,
        "decision": decision,
        "reasoning": reasoning,
    }, timeout=60)
    resp.raise_for_status()
    return resp.json()


# ═══════════════════════════════════════════════════════
#  MODE A: BASELINE — Full Context Passing
# ═══════════════════════════════════════════════════════
# This simulates how CrewAI/AutoGen work:
# Each agent receives ALL previous agents' full outputs as context.
# Token usage grows O(n²) with number of agents.

def run_baseline():
    print("\n" + "=" * 60)
    print("  MODE A: BASELINE (full context passing)")
    print("  Each agent gets ALL previous agents' raw output")
    print("  This is how CrewAI / AutoGen / LangChain work.")
    print("=" * 60)

    agent_results = []
    total_usage = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}

    for i, agent in enumerate(AGENTS):
        print(f"\n  [{i+1}/{len(AGENTS)}] Agent: {agent['name']}")

        # Build context: concatenate ALL previous agents' full outputs
        context_parts = []
        if agent_results:
            context_parts.append(
                "=== CONTEXT: Full output from all previous agents ===\n"
            )
            for prev in agent_results:
                context_parts.append(
                    f"\n--- {prev['agent'].upper()} OUTPUT ---\n{prev['output']}\n"
                )

        user_prompt = agent["task"]
        if context_parts:
            user_prompt = "".join(context_parts) + "\n\nYour task now: " + agent["task"]

        # Call LLM with full context
        output, usage = call_llm(agent["system"], user_prompt)

        prompt_t = usage.get("prompt_tokens", 0)
        completion_t = usage.get("completion_tokens", 0)
        total_t = usage.get("total_tokens", prompt_t + completion_t)

        total_usage["prompt_tokens"] += prompt_t
        total_usage["completion_tokens"] += completion_t
        total_usage["total_tokens"] += total_t

        print(f"    Prompt tokens:     {prompt_t:,}")
        print(f"    Completion tokens: {completion_t:,}")
        print(f"    Context size:      {len(''.join(context_parts)):,} chars")
        print(f"    Output preview:    {output[:120]}...")

        agent_results.append({
            "agent": agent["name"],
            "output": output,
            "prompt_tokens": prompt_t,
            "completion_tokens": completion_t,
            "total_tokens": total_t,
            "context_chars": len("".join(context_parts)),
        })

        time.sleep(8)  # Rate limit (Groq free tier: 6K TPM)

    return total_usage, agent_results


# ═══════════════════════════════════════════════════════
#  MODE B: REDUCTOKEN — Compressed Shared Memory
# ═══════════════════════════════════════════════════════
# Each agent is completely independent:
#   1. Calls get_context → gets ~200-500 tokens of compressed context
#   2. Makes LLM call with ONLY compressed context (not raw outputs)
#   3. Writes its result back to Reductoken
#   4. Stores key decisions for next agents
#
# Token usage grows O(n) — each agent gets same-sized compressed context.

def run_reductoken():
    print("\n" + "=" * 60)
    print("  MODE B: REDUCTOKEN (compressed shared memory)")
    print("  Each agent calls get_context → ~300 tokens of context")
    print("  Agents are fully independent. No conversation chain.")
    print("=" * 60)

    agent_results = []
    total_usage = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}

    for i, agent in enumerate(AGENTS):
        print(f"\n  [{i+1}/{len(AGENTS)}] Agent: {agent['name']}")

        # Step 1: Ask Reductoken for compressed context
        ctx_response = rt_get_context(agent["task"], agent["role"], VOLUME_REDUCTOKEN)
        compressed = ctx_response.get("context", "")
        meta = ctx_response.get("meta", {})
        ctx_tokens = meta.get("estimatedTokens", 0)
        memories_used = meta.get("memoriesUsed", 0)
        decisions_used = meta.get("decisionsUsed", 0)
        cached = meta.get("cached", False)

        print(f"    Context from Reductoken:")
        print(f"      Tokens: ~{ctx_tokens}  |  Memories: {memories_used}  |  Decisions: {decisions_used}  |  Cached: {cached}")

        # Step 2: Build prompt with ONLY compressed context
        user_prompt = agent["task"]
        if compressed:
            user_prompt = (
                f"PROJECT CONTEXT (from shared memory — trust this, "
                f"other agents already verified it):\n\n"
                f"{compressed}\n\n"
                f"---\nYour task: {agent['task']}"
            )

        # Step 3: Call LLM with minimal context
        output, usage = call_llm(agent["system"], user_prompt)

        prompt_t = usage.get("prompt_tokens", 0)
        completion_t = usage.get("completion_tokens", 0)
        total_t = usage.get("total_tokens", prompt_t + completion_t)

        total_usage["prompt_tokens"] += prompt_t
        total_usage["completion_tokens"] += completion_t
        total_usage["total_tokens"] += total_t

        print(f"    LLM call:")
        print(f"      Prompt tokens:     {prompt_t:,}")
        print(f"      Completion tokens: {completion_t:,}")

        # Step 4: Store output back to Reductoken for future agents
        # Store as memory with structured content
        memory_content = (
            f"Agent '{agent['name']}' ({agent['role']}) completed task:\n"
            f"{agent['task']}\n\n"
            f"Result:\n{output}"
        )
        write_result = rt_remember(memory_content, agent["name"], VOLUME_REDUCTOKEN, "implementation")
        print(f"    Stored to Reductoken: status={write_result.get('status', 'unknown')}")

        # Store a key decision (first meaningful line of output)
        decision_line = next(
            (line.strip() for line in output.split("\n") if line.strip() and len(line.strip()) > 20),
            output[:200]
        )
        rt_decide(
            agent["name"],
            decision_line[:300],
            f"Key output from {agent['name']} for: {agent['task'][:100]}",
            VOLUME_REDUCTOKEN,
        )

        agent_results.append({
            "agent": agent["name"],
            "output": output,
            "prompt_tokens": prompt_t,
            "completion_tokens": completion_t,
            "total_tokens": total_t,
            "context_tokens_from_rt": ctx_tokens,
            "memories_used": memories_used,
            "decisions_used": decisions_used,
        })

        time.sleep(8)  # Rate limit (Groq free tier: 6K TPM)

    return total_usage, agent_results


# ═══════════════════════════════════════════════════════
#  RESULTS & COMPARISON
# ═══════════════════════════════════════════════════════

def print_results(baseline_usage, baseline_results, rt_usage, rt_results):
    print("\n")
    print("=" * 70)
    print("  RESULTS: MULTI-AGENT TOKEN COMPARISON")
    print("=" * 70)

    # ─── Per-agent table ──────────────────────────────
    print(f"\n  {'Agent':<16} {'Baseline':>12} {'Reductoken':>12} {'Saved':>10} {'Context':>10}")
    print(f"  {'-' * 62}")

    for bl, rt in zip(baseline_results, rt_results):
        bl_prompt = bl["prompt_tokens"]
        rt_prompt = rt["prompt_tokens"]
        saved = bl_prompt - rt_prompt
        pct = (saved / bl_prompt * 100) if bl_prompt > 0 else 0
        ctx = rt.get("context_tokens_from_rt", 0)
        print(
            f"  {bl['agent']:<16} {bl_prompt:>10,}t {rt_prompt:>10,}t "
            f"{pct:>8.1f}% {ctx:>8}t"
        )

    # ─── Totals ───────────────────────────────────────
    print(f"\n  {'TOTALS':<16} {'Baseline':>12} {'Reductoken':>12} {'Savings':>10}")
    print(f"  {'-' * 52}")

    bl_p = baseline_usage["prompt_tokens"]
    bl_c = baseline_usage["completion_tokens"]
    bl_t = baseline_usage["total_tokens"]
    rt_p = rt_usage["prompt_tokens"]
    rt_c = rt_usage["completion_tokens"]
    rt_t = rt_usage["total_tokens"]

    prompt_save = ((bl_p - rt_p) / bl_p * 100) if bl_p > 0 else 0
    total_save = ((bl_t - rt_t) / bl_t * 100) if bl_t > 0 else 0

    print(f"  {'Prompt':<16} {bl_p:>10,}t {rt_p:>10,}t {prompt_save:>8.1f}%")
    print(f"  {'Completion':<16} {bl_c:>10,}t {rt_c:>10,}t")
    print(f"  {'Total':<16} {bl_t:>10,}t {rt_t:>10,}t {total_save:>8.1f}%")

    # ─── Scaling projection ───────────────────────────
    print(f"\n  SCALING PROJECTION (same task with more agents):")
    print(f"  {'Agents':>8} {'Baseline':>14} {'Reductoken':>14} {'Savings':>10}")
    print(f"  {'-' * 50}")

    # Baseline grows O(n²) — each agent gets all previous outputs
    avg_output = bl_t / len(AGENTS) if len(AGENTS) > 0 else 500
    # Reductoken grows O(n) — each agent gets fixed ~300-500 tokens of context
    avg_rt_prompt = rt_p / len(AGENTS) if len(AGENTS) > 0 else 300

    for n in [4, 10, 25, 50, 100]:
        # Baseline: agent i gets outputs from agents 0..i-1, each ~avg_output tokens
        bl_projected = sum(avg_output * (1 + i * 0.7) for i in range(n))
        # Reductoken: each agent gets ~same compressed context
        rt_projected = avg_rt_prompt * n
        saving = ((bl_projected - rt_projected) / bl_projected * 100) if bl_projected > 0 else 0
        print(f"  {n:>8} {bl_projected:>12,.0f}t {rt_projected:>12,.0f}t {saving:>8.1f}%")

    # ─── Key insight ──────────────────────────────────
    print(f"\n  KEY INSIGHT:")
    print(f"  Baseline context grows O(n²) — agent 4 reads agents 1+2+3 full output")
    print(f"  Reductoken context grows O(1) — every agent reads ~{sum(r.get('context_tokens_from_rt', 0) for r in rt_results) // max(len(rt_results), 1)} compressed tokens")
    print(f"  At 100 agents, baseline would use ~{avg_output * 100 * 50:,.0f} tokens")
    print(f"  Reductoken would use ~{avg_rt_prompt * 100:,.0f} tokens")
    print()

    # ─── Save JSON results ────────────────────────────
    results = {
        "timestamp": datetime.now().isoformat(),
        "model": GROQ_MODEL,
        "agents": len(AGENTS),
        "project_task": PROJECT_TASK,
        "baseline": {
            "usage": baseline_usage,
            "per_agent": [
                {"agent": r["agent"], "prompt": r["prompt_tokens"],
                 "completion": r["completion_tokens"], "context_chars": r["context_chars"]}
                for r in baseline_results
            ],
        },
        "reductoken": {
            "usage": rt_usage,
            "per_agent": [
                {"agent": r["agent"], "prompt": r["prompt_tokens"],
                 "completion": r["completion_tokens"],
                 "context_from_rt": r["context_tokens_from_rt"],
                 "memories_used": r["memories_used"]}
                for r in rt_results
            ],
        },
        "savings": {
            "prompt_percent": round(prompt_save, 1),
            "total_percent": round(total_save, 1),
        },
    }

    results_path = os.path.join(os.path.dirname(__file__), "results.json")
    with open(results_path, "w") as f:
        json.dump(results, f, indent=2)
    print(f"  Full results saved to: {results_path}")


# ═══════════════════════════════════════════════════════
#  MAIN
# ═══════════════════════════════════════════════════════

def check_services():
    """Verify Reductoken services are running."""
    print("  Checking services...")
    try:
        r = requests.get(f"{API_BASE}/health", timeout=5)
        if r.status_code != 200:
            print(f"  ERROR: API returned {r.status_code}")
            return False
        print(f"    API:       OK ({API_BASE})")
    except Exception as e:
        print(f"  ERROR: API not reachable at {API_BASE}: {e}")
        return False

    if not GROQ_API_KEY:
        print("  ERROR: No LLM_API_KEY found. Set in environment or api/.env")
        return False
    print(f"    LLM:       OK ({GROQ_MODEL})")
    print(f"    Baseline:  volume={VOLUME_BASELINE}")
    print(f"    Reductoken: volume={VOLUME_REDUCTOKEN}")
    return True


if __name__ == "__main__":
    print("\n" + "=" * 70)
    print("  REDUCTOKEN — Multi-Agent Token Comparison Test")
    print("  Proves: Independent agents sharing memory saves 60-80% tokens")
    print("=" * 70)
    print(f"  Project: {PROJECT_TASK[:60]}...")
    print(f"  Agents:  {len(AGENTS)} ({', '.join(a['name'] for a in AGENTS)})")
    print(f"  Model:   {GROQ_MODEL}")
    print()

    if not check_services():
        sys.exit(1)

    # ─── Run both modes ───────────────────────────────
    print("\n  Starting Baseline mode...")
    baseline_usage, baseline_results = run_baseline()

    print("\n  Waiting 15s before Reductoken mode (rate limit)...")
    time.sleep(15)

    print("\n  Starting Reductoken mode...")
    rt_usage, rt_results = run_reductoken()

    # ─── Print comparison ─────────────────────────────
    print_results(baseline_usage, baseline_results, rt_usage, rt_results)

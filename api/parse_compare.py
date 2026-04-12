import sys, json

d = json.load(sys.stdin)
b = d['baseline']
r = d['reductoken']
c = d['comparison']

print(f"PROMPT: {d['prompt'][:100]}...")
print()
print("--- BASELINE (dump ALL context into 1 LLM call) ---")
print(f"  Memories dumped: {b['memoriesInContext']}")
print(f"  Overflow:        {b.get('overflow', False)}")
print(f"  Prompt tokens:     {b['promptTokens']}")
print(f"  Completion tokens: {b['completionTokens']}")
print(f"  TOTAL tokens:      {b['tokensUsed']}")
print(f"  Time:              {b['elapsedMs']}ms")
print()
print("--- REDUCTOKEN (smart multi-agent) ---")
print(f"  Agents used: {r['agentCount']}")
for a in r['agents']:
    name = a['agent']
    tokens = a['tokensUsed']
    recalled = a['memoriesRecalled']
    written = a['memoriesWritten']
    print(f"    {name:20s} tokens={tokens:5d}  recalled={recalled}  written={written}")
print(f"  TOTAL tokens:      {r['tokensUsed']}")
print(f"  Time:              {r['elapsedMs']}ms")
print()
print("=== RESULT ===")
overflow_str = " (OVERFLOW - FAILED)" if b.get('overflow') else ""
print(f"  Baseline:   {c['baselineTokens']} tokens{overflow_str}")
print(f"  Reductoken: {c['reductokenTokens']} tokens")
print(f"  Saved:      {c['tokensSaved']} tokens ({c['percentSaved']})")
print(f"  WINNER:     {c['winner'].upper()}")

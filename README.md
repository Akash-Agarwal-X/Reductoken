# Reductoken — Shared Memory Layer for AI Agents

> **Track 2: Context Is All You Need**
> A shared memory layer that lets multiple AI agents read, write, and recall context — reducing redundant token usage by up to 77%.

---
## Team

| Name |
|------|
| [Aditya Kumar](https://www.linkedin.com/in/aditya-kumar15/) |
| [Akash Agarwal](https://www.linkedin.com/in/akash-agarwal2908/) |
| [Rushad Wankadia](https://www.linkedin.com/in/rushad-wankadia/) |
| [Aarti Nemade](https://www.linkedin.com/in/aarti-nemade/) |

## What It Does

Reductoken gives AI agents a **shared memory** so they stop repeating themselves. When Agent A learns something, Agent B can recall it instantly instead of re-processing the same context. The result: fewer tokens burned, faster responses, and agents that actually collaborate.

### Key Features

| Feature | Description |
|---------|-------------|
| **Hybrid Search** | pgvector semantic search + BM25 full-text search + cross-encoder reranking |
| **Guard LLM** | Every write is evaluated by an LLM — approve, reject (duplicate), or merge |
| **Memory Decay** | Biologically-inspired decay formula. Unused memories fade; accessed ones strengthen |
| **Drift Correction** | When new facts contradict old ones, old memories are superseded and fade naturally |
| **TOON Format** | Token-Oriented Object Notation — custom compact serialization, 40–60% smaller than JSON |
| **Volumes** | Isolated memory namespaces per project |
| **Spaces** | Team workspaces with RBAC (admin/member/viewer) and API key management |
| **GitHub Connector** | Sync README, issues, and PRs into memory via PAT |
| **Cross-Repo Dependency RAG** | Index code across repos, build a dependency graph, run impact analysis |
| **AutoDB Integration** | Text-to-SQL, migration risk analysis (sandboxed), query optimization |
| **MCP Server** | 14 tools for Claude Desktop / agent integration |
| **Real-time WebSocket** | Live updates when memories are written, recalled, or modified |
| **A/B Comparison** | Built-in baseline vs Reductoken endpoint for demonstrating savings |

**Proven results:** 77.3% token savings in A/B testing with 5 concurrent agents.

---

## Architecture

```
┌─────────────────┐       ┌──────────────────────────────────────────────┐
│   Frontend       │──────▶│   API  (Express + TypeScript)                │
│   React 19       │       │   ├─ /memory     write, recall, volumes     │
│   Vite + Nginx   │       │   ├─ /context    smart compressed context   │
│   port 5173      │       │   ├─ /spaces     teams, members, usage      │
│                  │       │   ├─ /autodb     text-to-SQL, migrations    │
│   8 pages:       │       │   ├─ /dependencies  cross-repo dep graph   │
│   Overview       │       │   ├─ /connectors    GitHub sync            │
│   Playground     │       │   ├─ /webhooks      GitHub push hooks      │
│   Volumes        │       │   ├─ /task          multi-agent orchestrator│
│   Spaces         │       │   ├─ /demo          simulation engine      │
│   Connectors     │       │   └─ /ws            real-time WebSocket    │
│   Dependencies   │       │        port 3001                            │
│   API Keys       │       └──────┬──────────┬──────────┬────────────────┘
│   Setup          │              │          │          │
└─────────────────┘              ▼          ▼          ▼
                       ┌──────────────┐ ┌────────┐ ┌──────────────┐
                       │ PostgreSQL 16 │ │ Redis 7│ │  Embedding   │
                       │ + pgvector    │ │ cache  │ │  Service     │
                       │ 8 tables      │ │        │ │  Python/Flask│
                       │ port 5434     │ │ 6380   │ │  port 8002   │
                       └──────────────┘ └────────┘ └──────────────┘
                                                   all-MiniLM-L6-v2
                                                   + cross-encoder

┌──────────────────┐
│   MCP Server     │  14 tools for Claude Desktop / AI agents
│   Node.js        │  Connects to API via REST
│   stdio transport│
└──────────────────┘
```

---

## Quick Start (Docker)

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/) installed
- An LLM API key (Groq free tier works — get one at [console.groq.com](https://console.groq.com))

### Steps

```bash
# 1. Clone the repo
git clone https://github.com/AgarwalAarush/reductoken.git
cd reductoken

# 2. Create your env file
cp .env.example .env
```

Edit `.env` and add your LLM API key:

```env
LLM_API_KEY=gsk_your_groq_key_here
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_MODEL=llama-3.1-8b-instant
```

```bash
# 3. Start everything (5 services)
docker compose up --build
```

Docker Compose starts the services in the correct order with health checks. Wait for all services to be healthy (the embedding service takes ~60s to load the ML model on first start).

```bash
# 4. Open the dashboard
open http://localhost:5173
```

### Services

| Service | URL | Description |
|---------|-----|-------------|
| **Frontend** | http://localhost:5173 | Dashboard UI (React + Nginx) |
| **API** | http://localhost:3001 | REST API + WebSocket |
| **PostgreSQL** | localhost:5434 | pgvector-enabled database |
| **Redis** | localhost:6380 | Caching layer |
| **Embedding** | localhost:8002 | Sentence transformer + reranker |

### Verify It's Running

```bash
# Health check
curl http://localhost:3001/health
# → {"status":"ok","service":"reductoken-api","version":"2.0.0"}
```

---

## Local Development (without Docker)

If you want to develop with hot reload:

```bash
# 1. Start infrastructure only
docker compose up postgres redis embedding -d

# 2. Start API (hot reload via nodemon)
cd api
npm install
npm run dev       # runs on :3001

# 3. Start frontend (Vite dev server)
cd ../frontend
npm install
npm run dev       # runs on :5174 with HMR
```

---

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `LLM_API_KEY` | **Yes** | — | API key for your LLM provider (Groq, OpenAI, etc.) |
| `LLM_BASE_URL` | No | — | Custom LLM base URL (e.g. `https://api.groq.com/openai/v1`) |
| `LLM_MODEL` | No | `llama-3.1-8b-instant` | LLM model name |
| `PG_HOST` | No | `localhost` | PostgreSQL host |
| `PG_PORT` | No | `5434` | PostgreSQL port |
| `PG_USER` | No | `rt_user` | PostgreSQL user |
| `PG_PASSWORD` | No | `rt_password` | PostgreSQL password |
| `PG_DATABASE` | No | `reductoken` | Database name |
| `REDIS_URL` | No | `redis://localhost:6380` | Redis connection string |
| `EMBEDDING_SERVICE` | No | `http://localhost:8002` | Embedding service URL |
| `CLIENT_ORIGIN` | No | `http://localhost:5174` | CORS origin for frontend |
| `AUTODB_API_KEY` | No | — | AutoDB API key (for text-to-SQL, migrations) |
| `AUTODB_CONNECTION_ID` | No | — | AutoDB connection ID |

> When running with Docker Compose, all defaults are overridden automatically in `docker-compose.yml`. You only need to set `LLM_API_KEY`.

---

## API Authentication

Protected routes require an API key passed via header:

```bash
# Using x-api-key header
curl -H "x-api-key: rtk_your_key_here" http://localhost:3001/memory/volumes

# Or using Authorization header
curl -H "Authorization: Bearer rtk_your_key_here" http://localhost:3001/memory/volumes
```

API keys are generated when you create a Space and add members in the dashboard. Public routes (`/health`, `/demo/*`, `/spaces` create/list) don't require a key.

---

## API Endpoints

### Health (public)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Service status, name, version |

### Memory (protected)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/memory/write` | Write a memory (entity extraction, dedup guard, embedding) |
| POST | `/memory/recall` | Hybrid semantic + BM25 search with cross-encoder reranking |
| POST | `/memory/decide` | Store a structured decision with reasoning |
| GET | `/memory/volumes` | List all volumes |
| DELETE | `/memory/volumes/:volumeId` | Delete a volume and all its data |
| GET | `/memory/stats/:volumeId` | Volume statistics |
| GET | `/memory/list/:volumeId` | List memories (filter by agent, category) |
| GET | `/memory/analytics/:volumeId` | Full analytics (by agent, category, entities) |
| GET | `/memory/decay/:volumeId` | Memory decay & drift correction stats |
| POST | `/memory/decay/sweep` | Manually trigger a decay sweep |
| POST | `/memory/decay/reinforce` | Reinforce a memory to resist decay |
| GET | `/memory/savings` | Token savings breakdown |

### Context (protected)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/context` | Compressed working context for a task |
| POST | `/context/summarize/:volumeId` | Refresh the project summary for a volume |

### Spaces (mixed)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/spaces` | Create a space (public) |
| GET | `/spaces` | List all spaces (public) |
| GET | `/spaces/:spaceId` | Space details + members |
| POST | `/spaces/:spaceId/members` | Add a member (admin/member role required) |
| DELETE | `/spaces/:spaceId/members/:memberId` | Remove a member (admin only) |
| DELETE | `/spaces/:spaceId` | Delete a space |
| GET | `/spaces/:spaceId/usage` | Token usage analytics (protected) |

### AutoDB (protected)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/autodb/status` | Check if AutoDB is configured |
| POST | `/autodb/setup` | Register Postgres with AutoDB |
| GET | `/autodb/connections` | List registered connections |
| GET | `/autodb/schema/:connectionId?` | Get introspected schema |
| POST | `/autodb/query` | Natural language → SQL |
| POST | `/autodb/execute` | Execute raw SQL with guardrails |
| POST | `/autodb/migration/analyze` | Sandbox migration analysis (risk, rollback plan) |
| POST | `/autodb/migration/execute` | Execute analyzed migration (needs approval token) |
| GET | `/autodb/migration/status/:requestId` | Migration status |
| POST | `/autodb/optimize` | Query optimization suggestions |

### Dependencies (protected)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/dependencies/index/github` | Index a GitHub repo's dependency graph |
| POST | `/dependencies/index/file` | Index a single file |
| POST | `/dependencies/impact` | Impact analysis on a symbol change |
| GET | `/dependencies/graph` | Full dependency graph |
| GET | `/dependencies/search?q=` | Semantic symbol search |
| GET | `/dependencies/repos` | List indexed repos |

### Connectors (protected)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/connectors/github` | Sync GitHub repo (README, issues, PRs) into memory |

### Webhooks (protected)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/webhooks/github` | GitHub push hook — auto-reindex changed files |

### Task Orchestrator (protected)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/task/execute` | Run a multi-step orchestrated task |
| GET | `/task/status/:taskId` | Task execution status |
| POST | `/task/seed` | Seed 30 realistic demo memories |
| POST | `/task/baseline` | Baseline: same prompt with ALL memories (no optimization) |
| POST | `/task/compare` | A/B comparison: baseline vs Reductoken |

### Demo (public)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/demo/simulate` | Run a multi-agent simulation (streamed via WebSocket) |

### WebSocket
```
ws://localhost:3001/ws?volume=your-project
```
Real-time events: memory writes, recalls, decisions, task steps, demo events.

---

## MCP Server (14 Tools)

The MCP server lets AI agents (Claude Desktop, etc.) interact with Reductoken's memory layer.

### Setup

Add to your Claude Desktop config (`~/.config/claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "reductoken": {
      "command": "node",
      "args": ["path/to/reductoken/mcp-server/index.js"],
      "env": {
        "REDUCTOKEN_API_URL": "http://localhost:3001",
        "REDUCTOKEN_VOLUME": "your-project",
        "REDUCTOKEN_API_KEY": "rtk_your_api_key_here"
      }
    }
  }
}
```

### Install Dependencies

```bash
cd mcp-server
npm install
```

### Tools

| # | Tool | Description |
|---|------|-------------|
| 1 | `get_context` | Get compressed working context before starting any task |
| 2 | `remember` | Save knowledge to shared memory with dedup guard |
| 3 | `recall` | Hybrid search with cross-encoder reranking (zero LLM tokens) |
| 4 | `decide` | Record a structured decision (prioritized in context) |
| 5 | `list_volumes` | List all project memory spaces |
| 6 | `memory_stats` | Analytics for a volume — counts, agents, categories, entities |
| 7 | `memory_decay` | Decay and drift correction stats |
| 8 | `memory_reinforce` | Pin a memory to protect it from decay |
| 9 | `dep_impact` | Impact analysis before code changes (traces dependents with risk levels) |
| 10 | `dep_index` | Index a GitHub repo into the cross-repo dependency graph |
| 11 | `dep_search` | Semantic search for symbols across indexed repos |
| 12 | `migrate_analyze` | Sandbox-test a SQL migration (risk score, rollback plan) |
| 13 | `migrate_execute` | Execute an approved migration (requires approval token) |
| 14 | `query_optimize` | SQL query optimization (execution plan, rewrites, index suggestions) |

---

## How It Works

### Memory Write Pipeline

```
Agent writes a memory
        │
        ▼
  ┌─────────────┐     ┌──────────────┐     ┌──────────────┐
  │ Embed with   │────▶│ Guard LLM    │────▶│ Store in     │
  │ MiniLM-L6-v2│     │ approve /    │     │ PostgreSQL   │
  │ (384 dims)   │     │ reject /     │     │ + pgvector   │
  └─────────────┘     │ merge        │     └──────────────┘
                      └──────────────┘            │
                         │ If similar              ▼
                         │ memory exists    ┌──────────────┐
                         ▼                  │ Extract      │
                    Mark old as             │ entities     │
                    "superseded"            │ + log tokens │
                    (drift correction)      └──────────────┘
```

### Memory Recall Pipeline

```
Agent queries memory
        │
        ▼
  ┌─────────────┐     ┌──────────────┐     ┌──────────────┐
  │ pgvector     │     │ BM25         │     │ Cross-encoder│
  │ cosine sim   │────▶│ full-text    │────▶│ reranker     │──▶ Results
  │ (semantic)   │     │ (keyword)    │     │ (precision)  │
  └─────────────┘     └──────────────┘     └──────────────┘
```

Hybrid search: semantic catches meaning, BM25 catches exact terms embeddings miss, cross-encoder reranks for precision.

### Memory Decay

Memories decay over time using a biologically-inspired formula:

```
D(t) = α · e^(-λ · age_days) + (1-α) · R(t)

Where:
  α   = 0.7  (weight between time decay and reinforcement)
  λ   = 0.02 per memory (half-life ≈ 35 days)
  R(t) = reinforcement from access (diminishing returns)
```

- **Active** → memory is fresh, high decay score, returned in searches
- **Superseded** → replaced by a newer fact (drift correction), fading at 2× speed
- **Decayed** → 90+ days without access, effectively invisible

### Drift Correction

When a new memory is semantically similar (cosine 0.65–0.95) to an existing one:
1. Guard LLM decides if it's an update or duplicate
2. If update: old memory is marked `superseded`, decay rate doubles
3. Old fact fades naturally while the fresh fact takes precedence
4. No data loss — superseded memories remain queryable at reduced weight

### TOON Format

Token-Oriented Object Notation — 40–60% fewer tokens than JSON:

```
JSON:   {"entities":[{"name":"Redis","type":"tech"}]}
TOON:   E:Redis/tech

Rules: : key/value, , items, | sections, / sub-fields, > relationships
```

---

## Database Schema

8 tables on PostgreSQL 16 + pgvector:

| Table | Purpose |
|-------|---------|
| `rt_memories` | Core memory store (content, embedding, decay score, drift status, entities) |
| `rt_summaries` | Hierarchical summaries (chunk → file → task → project levels) |
| `rt_decisions` | Structured decisions with reasoning and embeddings |
| `rt_tasks` | Multi-step orchestrated tasks with prompt embeddings |
| `rt_spaces` | Team/org namespaces |
| `rt_space_members` | Space membership with API keys (`rtk_*`) and roles |
| `rt_token_log` | Token usage tracking per operation |
| `rt_dep_nodes` / `rt_dep_edges` | Cross-repo dependency graph (directed, weighted edges) |

Indexes: HNSW on all vector columns, GIN on tsvector, B-tree on volume_id / agent / status / created_at.

---

## Frontend Pages

| Page | Description |
|------|-------------|
| **Overview** | Token savings dashboard with ring chart, breakdown by source (TOON, retrieval, dedup, decay, cache, orchestration) |
| **Playground** | Interactive agent simulation — watch 3 agents collaborate with live WebSocket events |
| **Volumes** | Browse and manage memory volumes. Create, view memories, delete |
| **Spaces** | Team workspace management — create spaces, manage members and roles, view token usage |
| **Connectors** | GitHub connector — sync repos into memory volumes |
| **Dependencies** | Cross-repo dependency graph visualization and impact analysis |
| **API Keys** | Generate and manage API keys. Activate/deactivate keys for the session |
| **Setup** | Onboarding: MCP server JSON config, REST API endpoint reference, all 14 MCP tools |

---

## Deployment

### Docker Compose (Production)

```bash
# Build and run with production config
docker compose -f docker-compose.prod.yml up --build -d
```

Production differences from dev:
- No exposed database/Redis ports (internal only)
- `restart: always` on all services
- Frontend serves on port 80 with nginx reverse proxy to API
- Redis maxmemory 256MB with LRU eviction

### Kubernetes (GKE)

K8s manifests are in `k8s/` (9 files):

```bash
# 1. Build images for amd64
docker buildx build --platform linux/amd64 -t YOUR_REGISTRY/api:latest -f api/Dockerfile ./api
docker buildx build --platform linux/amd64 -t YOUR_REGISTRY/frontend:latest -f frontend/Dockerfile ./frontend
docker buildx build --platform linux/amd64 -t YOUR_REGISTRY/embedding:latest -f embedding_service/Dockerfile ./embedding_service

# 2. Push to your container registry
docker push YOUR_REGISTRY/api:latest
docker push YOUR_REGISTRY/frontend:latest
docker push YOUR_REGISTRY/embedding:latest

# 3. Update image references in k8s/*.yaml, then apply in order:
kubectl apply -f k8s/namespace.yaml
kubectl apply -f k8s/secrets.yaml
kubectl apply -f k8s/configmap.yaml
kubectl apply -f k8s/postgres.yaml
kubectl apply -f k8s/redis.yaml
kubectl apply -f k8s/embedding.yaml
kubectl apply -f k8s/api.yaml
kubectl apply -f k8s/frontend.yaml
kubectl apply -f k8s/ingress.yaml

# 4. Get external IP
kubectl get ingress -n reductoken
```

### Cloud Run

For a quick public URL:

```bash
gcloud run deploy reductoken-frontend \
  --image=YOUR_REGISTRY/frontend-cloudrun:latest \
  --region=us-central1 \
  --port=8080 \
  --allow-unauthenticated
```

---

## Project Structure

```
reductoken/
├── api/                          # Express + TypeScript backend
│   ├── src/
│   │   ├── server.ts             # App setup, DB migrations, route registration
│   │   ├── index.ts              # Entry point
│   │   ├── config/               # Environment config, Passport
│   │   ├── db/                   # PostgreSQL, Redis, embedding connections
│   │   ├── middleware/            # requireKey, requireRole, ensureAuth
│   │   ├── routes/               # All route handlers
│   │   │   ├── memory.ts         # /memory/* (write, recall, decide, volumes, decay)
│   │   │   ├── contact.ts        # /context (smart context retrieval)
│   │   │   ├── auth.ts           # /spaces (create, members, usage)
│   │   │   └── jobs/             # /autodb, /dependencies, /connectors, /webhooks, /task
│   │   ├── services/             # Business logic (memory, spaces, guard, context)
│   │   ├── utils/                # TOON format, entity extraction
│   │   └── ws/                   # WebSocket broadcast
│   ├── Dockerfile
│   └── package.json
│
├── frontend/                     # React 19 + Vite 8 + Tailwind 4
│   ├── src/
│   │   ├── App.tsx               # All 8 pages
│   │   ├── index.css             # Full styling
│   │   └── lib/api.ts            # API client with auth + dynamic URLs
│   ├── nginx.conf                # Production reverse proxy config
│   ├── Dockerfile
│   └── package.json
│
├── embedding_service/            # Python Flask + sentence-transformers
│   ├── embedding_service.py      # /embed, /embed_batch, /rerank, /health
│   └── Dockerfile
│
├── mcp-server/                   # MCP server for Claude Desktop
│   ├── index.js                  # 14 tools, stdio transport
│   └── package.json
│
├── k8s/                          # Kubernetes manifests (9 files)
├── docker-compose.yml            # Development (5 services)
├── docker-compose.prod.yml       # Production
├── .env.example                  # Environment template
└── schema.sql                    # Database schema reference
```

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | React 19, Vite 8, Tailwind CSS 4 |
| **API** | Express, TypeScript, WebSocket (ws) |
| **Database** | PostgreSQL 16 + pgvector (HNSW indexes) |
| **Cache** | Redis 7 (AOF persistence) |
| **Embeddings** | all-MiniLM-L6-v2 (384-dim) + ms-marco cross-encoder reranker |
| **LLM** | OpenAI-compatible (Groq, OpenAI, etc.) with retry + backoff |
| **MCP** | Model Context Protocol SDK (stdio transport) |
| **Infra** | Docker Compose, Kubernetes (GKE), Cloud Run |

---

## Live Demo

**Public URL:** https://reductoken-frontend-770871054693.us-central1.run.app

---

## License

MIT

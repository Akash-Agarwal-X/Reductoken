# Reductoken — Shared Memory Layer for AI Agents

> **Track 2: Context Is All You Need**
> A shared memory layer that lets multiple AI agents read, write, and recall context — reducing redundant token usage by up to 77%.

## What It Does

Reductoken gives AI agents a **shared memory** so they stop repeating themselves. When Agent A learns something, Agent B can recall it instantly instead of re-processing the same context. The result: fewer tokens burned, faster responses, and agents that actually collaborate.

**Key features:**
- **Hybrid search** — pgvector semantic search + full-text search + cross-encoder reranking
- **Smart deduplication** — LLM guard rejects duplicate/low-value writes automatically
- **Volumes** — isolated memory namespaces per project
- **Spaces** — team workspaces with member roles and token usage tracking
- **GitHub Connector** — sync README, issues, and PRs into memory via PAT
- **Cross-Repo Dependency RAG** — index code across repos, build a dependency graph, and run impact analysis ("changing X in Repo A will break Y in Repo B")
- **MCP Server** — 6 tools for agent integration (context, write, recall, decide, list, search)
- **Real-time** — WebSocket updates when new memories are written

**Proven results:** 77.3% token savings in A/B testing with 5 concurrent agents.

## Architecture

```
┌─────────────┐     ┌─────────────────────────────────────────┐
│  Frontend    │────▶│  API  (Express + TypeScript)             │
│  React/Vite  │     │  ├─ /memory   (write, recall, volumes)  │
│  port 5173   │     │  ├─ /context  (smart context endpoint)  │
│              │     │  ├─ /spaces   (teams, members, usage)   │
└─────────────┘     │  ├─ /connectors (GitHub sync)            │
                    │  └─ /ws       (real-time updates)        │
                    │        port 3001                          │
                    └──────┬──────┬──────┬───────────────────────┘
                           │      │      │
              ┌────────────┘      │      └────────────┐
              ▼                   ▼                    ▼
   ┌──────────────┐    ┌──────────────┐     ┌──────────────┐
   │  PostgreSQL   │    │    Redis     │     │  Embedding   │
   │  + pgvector   │    │  (cache)     │     │  Service     │
   │  port 5434    │    │  port 6380   │     │  (Python)    │
   └──────────────┘    └──────────────┘     │  port 8002   │
                                            └──────────────┘
                                       all-MiniLM-L6-v2 + reranker
```

## Quick Start (Docker)

**Prerequisites:** Docker and Docker Compose installed.

```bash
# 1. Clone the repo
git clone https://github.com/YOUR_USER/reductoken.git
cd reductoken

# 2. Add your LLM API key
cp .env.example .env
# Edit .env and set LLM_API_KEY (e.g. Groq, OpenAI, etc.)

# 3. Start everything
docker compose up --build
```

That's it. Five services start in order with health checks:

| Service     | URL                      | Description                          |
|-------------|--------------------------|--------------------------------------|
| Frontend    | http://localhost:5173    | Dashboard UI                         |
| API         | http://localhost:3001    | REST + WebSocket                     |
| PostgreSQL  | localhost:5434           | pgvector-enabled database            |
| Redis       | localhost:6380           | Caching layer                        |
| Embedding   | localhost:8002           | Sentence transformer + reranker      |

## Local Development (without Docker)

```bash
# 1. Start infrastructure
docker compose up postgres redis embedding -d

# 2. Start API
cd api
npm install
cp ../.env .env   # or set env vars
npm run dev       # runs on :3001 with hot reload

# 3. Start frontend
cd frontend
npm install
npm run dev       # runs on :5174
```

## Environment Variables

| Variable           | Required | Default                  | Description                     |
|--------------------|----------|--------------------------|---------------------------------|
| `LLM_API_KEY`      | Yes      | —                        | API key for LLM (Groq, OpenAI) |
| `LLM_BASE_URL`     | No       | —                        | Custom LLM endpoint URL         |
| `LLM_MODEL`        | No       | `llama-3.1-8b-instant`   | Model name                      |
| `PG_HOST`          | No       | `localhost`              | PostgreSQL host                 |
| `PG_PORT`          | No       | `5434`                   | PostgreSQL port                 |
| `REDIS_URL`        | No       | `redis://localhost:6380` | Redis connection string         |
| `EMBEDDING_SERVICE`| No       | `http://localhost:8002`  | Embedding service URL           |

## API Endpoints

### Memory
| Method | Endpoint               | Description                       |
|--------|------------------------|-----------------------------------|
| POST   | `/memory/write`        | Write a memory (with LLM guard)   |
| POST   | `/memory/recall`       | Hybrid search + reranker          |
| POST   | `/memory/decide`       | Store an agent decision            |
| GET    | `/memory/volumes`      | List all volumes                  |
| GET    | `/memory/stats/:id`    | Volume statistics                 |
| GET    | `/memory/analytics/:id`| Volume analytics (agents, entities)|

### Context
| Method | Endpoint     | Description                           |
|--------|-------------|---------------------------------------|
| POST   | `/context`   | Smart context retrieval for agents    |

### Spaces
| Method | Endpoint                         | Description              |
|--------|----------------------------------|--------------------------|
| POST   | `/spaces`                        | Create a space           |
| GET    | `/spaces`                        | List spaces              |
| GET    | `/spaces/:id`                    | Space details + members  |
| POST   | `/spaces/:id/members`            | Add member               |
| DELETE  | `/spaces/:id/members/:memberId` | Remove member            |
| GET    | `/spaces/:id/usage`              | Token usage analytics    |

### Connectors
| Method | Endpoint              | Description                              |
|--------|-----------------------|------------------------------------------|
| POST   | `/connectors/github`  | Sync GitHub repo (README, issues, PRs)   |

### Dependencies (Cross-Repo RAG)
| Method | Endpoint                      | Description                                          |
|--------|-------------------------------|------------------------------------------------------|
| POST   | `/dependencies/index/github`  | Index a GitHub repo's dependency graph               |
| POST   | `/dependencies/index/file`    | Index a single file manually                         |
| POST   | `/dependencies/impact`        | Run impact analysis on a symbol change               |
| GET    | `/dependencies/graph`         | Get the full dependency graph                        |
| GET    | `/dependencies/search?q=`     | Semantic search for symbols                          |
| GET    | `/dependencies/repos`         | List all indexed repos                               |

### MCP Tools
`context_retrieve`, `memory_write`, `memory_recall`, `memory_decide`, `memory_list`, `memory_search`

## Tech Stack

- **Frontend:** React 19, Vite 8, Tailwind CSS 4
- **API:** Express, TypeScript, WebSocket
- **Database:** PostgreSQL 16 + pgvector
- **Cache:** Redis 7
- **Embeddings:** all-MiniLM-L6-v2 (384d) + ms-marco cross-encoder reranker
- **LLM:** Configurable (Groq/OpenAI compatible)
- **Infra:** Docker Compose, optional Kubernetes (k8s/ dir)
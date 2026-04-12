// Seed 200+ realistic memories at scale to simulate months of team work
import fetch from "node-fetch";

const API = "http://localhost:3001";
const VOLUME = "hackathon-demo";

const memories: Array<{ content: string; agent: string }> = [
  // === Architecture (detailed) ===
  { agent: "architect", content: "The project uses a microservices architecture with 8 services: API gateway (Express.js), auth service (Passport + JWT), payment service (Stripe integration), notification service (Firebase + SendGrid), analytics service (Python → TypeScript migration), search service (Elasticsearch 8.11), file storage service (S3 + CloudFront CDN), and the admin dashboard (Next.js 14 with App Router). Each service runs in its own Kubernetes pod with horizontal autoscaling based on CPU and request latency." },
  { agent: "architect", content: "Authentication uses JWT with RS256 signing. Access tokens expire in 15 minutes, refresh tokens in 7 days with automatic rotation. We store token families to detect token replay attacks. The auth service handles Google OAuth, GitHub OAuth, email/password with bcrypt (rounds=12), and SAML SSO for enterprise customers." },
  { agent: "architect", content: "Database layer: Primary PostgreSQL 16 on AWS RDS Multi-AZ in us-east-1 with read replicas in eu-west-1 and ap-southeast-1. Redis 7.2 cluster for session caching, rate limiting (sliding window algorithm), pub/sub between services, and job queues (Bull). MongoDB 7 for analytics event streams, user behavior tracking, and feature flag storage." },
  { agent: "architect", content: "API gateway handles rate limiting at 1000 req/min per API key for standard tier, 5000/min for pro tier, and 20000/min for enterprise. Rate limiting uses a sliding window counter algorithm in Redis. The gateway also handles request/response transformation, API versioning (v1, v2), and circuit breaker patterns with a 5-second timeout and 3-failure threshold." },
  { agent: "architect", content: "Message queue architecture: RabbitMQ for inter-service async communication with dead letter queues. Event types include user.created, payment.completed, subscription.changed, notification.send, analytics.track. Each service has its own consumer group with at-least-once delivery semantics. We use the outbox pattern for reliable event publishing." },
  { agent: "architect", content: "Search infrastructure: Elasticsearch 8.11 cluster (3 data nodes, 2 master-eligible) behind the search service. Indexes include: products (50M docs), users (2M docs), orders (20M docs), support_tickets (500K docs). Using BM25 with custom analyzers for multi-language support (EN, ES, FR, DE, JA). Re-indexing runs nightly via a Kubernetes CronJob." },
  { agent: "architect", content: "CDN and file storage: CloudFront distribution with S3 origin for static assets and user uploads. Signed URLs for private files with 1-hour expiry. Image processing pipeline: upload → S3 → Lambda (sharp) → resize to 3 variants (thumb 150px, medium 600px, large 1200px) → S3 + CloudFront invalidation. Average upload processing time: 2.3 seconds." },
  { agent: "architect", content: "Caching strategy: L1 cache is in-memory (LRU, 512MB per pod), L2 is Redis (shared across pods), L3 is CDN edge cache. Cache invalidation uses pub/sub events. TTLs: user profiles 5min, product listings 15min, search results 2min, static configs 1hr. Cache hit rate averages 87% across all services." },

  // === Infrastructure (detailed) ===
  { agent: "devops", content: "Deployed on AWS EKS (Kubernetes 1.29) across 3 availability zones in us-east-1 (us-east-1a, 1b, 1c). Worker nodes: 6x m6i.2xlarge (8 vCPU, 32GB RAM each). Cluster autoscaler configured min 4, max 12 nodes. Pod autoscaler targets 70% CPU utilization. Total monthly AWS bill averaging $18,400 with Reserved Instances." },
  { agent: "devops", content: "CI/CD pipeline via GitHub Actions: PR → lint (ESLint + Prettier) → unit tests (Jest, 2847 tests, 94% coverage) → build Docker images → push to ECR → deploy to staging → integration tests (Playwright, 312 e2e tests) → manual approval → deploy to production. Average pipeline time: 14 minutes. Deployment frequency: 3-5x per day." },
  { agent: "devops", content: "Docker images stored in AWS ECR. Base image: node:20-alpine (127MB). Multi-stage builds reduce image size by 60%. Image scanning with Trivy runs on every push. Currently 3 medium vulnerabilities in transitive dependencies being tracked in JIRA." },
  { agent: "devops", content: "Terraform manages all infrastructure with state in S3 (us-east-1) and DynamoDB locking. Modules: networking (VPC, subnets, NAT gateways), compute (EKS, node groups), databases (RDS, ElastiCache, DocumentDB), monitoring (CloudWatch, Datadog), security (IAM, KMS, WAF). Total of 847 managed resources across staging and production." },
  { agent: "devops", content: "Monitoring stack: Datadog for metrics and APM (distributed tracing across all services), PagerDuty for on-call alerts with 15-minute SLA for P1 incidents, Sentry for error tracking (currently 23 unresolved errors, 4 P2), CloudWatch for AWS resource monitoring, Grafana dashboards for business metrics." },
  { agent: "devops", content: "Disaster recovery: RDS automated backups every 6 hours with 30-day retention. Point-in-time recovery tested monthly. Multi-region failover tested quarterly (last test: March 2026, RTO was 12 minutes, RPO was 3 minutes). Redis cluster has automatic failover. S3 cross-region replication to eu-west-1." },
  { agent: "devops", content: "Security: WAF rules block common attack patterns (SQLi, XSS, bot traffic). TLS 1.3 everywhere. Secrets in AWS Secrets Manager, rotated every 90 days. Network policies in Kubernetes restrict inter-pod communication. Last penetration test (Feb 2026) found 2 low-severity issues, both resolved." },
  { agent: "devops", content: "Cost optimization initiatives: Migrated 3 services from m5.xlarge to Graviton-based m6g.xlarge saving 20% compute costs. Implemented S3 Intelligent Tiering saving $2,100/month on storage. Reserved Instances for RDS saved $4,800/month compared to on-demand." },

  // === Sprint/Project Updates (many) ===
  { agent: "scrum-master", content: "Sprint 23 goals: implement multi-tenant billing, fix OAuth refresh bug for iOS users, add webhook retry logic with exponential backoff, and begin search service migration to v2 API." },
  { agent: "scrum-master", content: "Sprint 23 day 3 standup: Multi-tenant billing PR is 60% complete, waiting on DB migration review. OAuth bug root cause identified — race condition in token rotation when multiple tabs refresh simultaneously. Webhook retry PR submitted for review." },
  { agent: "scrum-master", content: "Sprint 23 day 5: OAuth fix deployed to staging, testing with 500 simulated iOS sessions. Multi-tenant billing migration blocked on DBA review of the organizations table schema — needs partitioning strategy for >10K orgs." },
  { agent: "scrum-master", content: "Sprint 23 day 8: OAuth fix verified in staging, deploying to production tomorrow. Multi-tenant billing unblocked after DBA approved hash-based partitioning. Webhook retry merged and in staging. Search v2 migration deferred to Sprint 24 due to capacity." },
  { agent: "scrum-master", content: "Sprint 23 retrospective: Velocity was 36 points (target 38). Blocked 2 days on DBA review — action item: add DBA to sprint planning. OAuth fix took longer than estimated — need better iOS testing environment. Positive: webhook retry shipped with zero bugs." },
  { agent: "scrum-master", content: "Sprint 24 planning: Priority items — search service v2 migration (13 points), mobile offline mode v1 (8 points), email provider migration SendGrid → SES (5 points), analytics dashboard redesign (8 points), GraphQL schema for mobile API (8 points). Total committed: 42 points." },
  { agent: "scrum-master", content: "Sprint 24 day 2: Search v2 migration started — Alex is mapping Elasticsearch index schema to new v2 format. Mobile offline mode: Priya prototyping with SQLite + service worker. Email migration: Marcus running parallel sends through both providers." },
  { agent: "scrum-master", content: "Sprint 24 day 5: Search v2 migration hitting performance issue — query latency increased 3x with new analyzers. Alex investigating. Mobile offline mode prototype working but sync conflicts need resolution strategy. Email A/B test shows SES deliverability 0.3% higher than SendGrid." },
  { agent: "scrum-master", content: "Sprint 24 day 7: Search performance fixed — added field-level boosting and reduced shard count from 10 to 5. Mobile offline: decided on last-write-wins with conflict log for manual resolution. Email migration approved to proceed — will cut over next sprint." },
  { agent: "scrum-master", content: "Sprint 24 day 9 standup: Search v2 in staging with 95th percentile latency at 145ms (target <200ms). Mobile offline v1 complete, entering QA. Analytics dashboard 70% redesigned. GraphQL schema PR submitted, 47 queries and 12 mutations defined." },
  { agent: "scrum-master", content: "Sprint 24 retrospective: Hit 40 of 42 points. Search migration was the biggest risk but Alex handled it well. Mobile offline sync strategy debate consumed 2 days of meetings — need to timebox architectural discussions. GraphQL schema review was smooth." },
  { agent: "scrum-master", content: "Sprint 25 planning: Mobile offline v2 with real-time sync (13 points), complete SES migration (5 points), implement API key management UI (8 points), payment service multi-currency support (13 points), begin legacy Python analytics sunset (5 points). Total: 44 points." },
  { agent: "scrum-master", content: "Sprint 25 day 3: Multi-currency payment hitting UN currency code edge cases — Jake found 7 currencies where Stripe handles differently than PayPal. Mobile sync: implementing CRDT-based resolution algorithm. SES migration: 50% of transactional emails switched over." },

  // === Team Members (detailed) ===
  { agent: "hr-system", content: "Sarah Chen — Tech Lead. 4 years at company. Owns API gateway and auth service. Expert in distributed systems, JWT security, rate limiting algorithms. Leading the GraphQL migration initiative. Reviews all security-related PRs. On-call rotation: Week 1 of each month." },
  { agent: "hr-system", content: "Alex Martinez — Senior Backend Engineer. 2 years at company. Owns search service and file storage. Expert in Elasticsearch, S3, CDN optimization. Currently leading search v2 migration. Mentoring Jake on TypeScript patterns. On-call rotation: Week 2." },
  { agent: "hr-system", content: "Priya Patel — Frontend Lead. 3 years at company. Owns admin dashboard (Next.js 14), mobile app (React Native), and design system (Radix UI + Tailwind). Leading mobile offline mode initiative. Expert in React, state management, accessibility. On-call rotation: Week 3." },
  { agent: "hr-system", content: "Jake Thompson — Backend Engineer. 1 year at company. Assigned to analytics service rewrite (Python → TypeScript). Working on multi-currency payment support. Learning Elasticsearch from Alex. Estimated 3 sprints remaining on analytics rewrite. On-call rotation: Week 4." },
  { agent: "hr-system", content: "Marcus Williams — DevOps Engineer. 3 years at company. Owns all infrastructure, CI/CD, monitoring, and security. Leading cost optimization initiative (saved $7,000/month so far). Managing email provider migration (SendGrid → SES). Expert in Terraform, Kubernetes, AWS." },
  { agent: "hr-system", content: "Lisa Nguyen — QA Lead. 2 years at company. Owns test automation framework (Playwright). Maintains 312 e2e tests, 2847 unit tests. Leading mobile testing strategy for offline mode. On-call for production smoke tests after deployments." },
  { agent: "hr-system", content: "New hire: David Kim joining as Junior Frontend Engineer starting April 14. Will focus on accessibility improvements and design system documentation. Assigned Priya as mentor." },

  // === Technical Decisions (detailed) ===
  { agent: "architect", content: "Decision record DR-042: Migrate mobile API from REST to GraphQL by Q3 2026. Rationale: reduce over-fetching by estimated 40%, type-safe client generation with GraphQL Code Generator, better mobile performance on slow connections. Risk: team learning curve. Mitigation: Sarah leading workshops, starting with read-only queries." },
  { agent: "architect", content: "Decision record DR-043: Adopt CRDTs for mobile offline sync instead of operational transforms. Rationale: CRDTs are eventually consistent without central coordination, simpler conflict resolution, proven at scale (Figma, Linear). Using Yjs library. Trade-off: larger payload sizes (~15% overhead)." },
  { agent: "architect", content: "Decision record DR-044: Move rate limiting from application layer to Kong API Gateway. Timeline: end of April 2026. Benefits: centralized policy management, better observability, reduced application complexity. Kong configuration managed via Terraform. Impact: remove ~800 lines of rate limiting code from each service." },
  { agent: "architect", content: "Decision record DR-045: Adopt feature flags using LaunchDarkly instead of custom MongoDB-based system. Rationale: real-time flag updates, percentage rollouts, built-in analytics. Cost: $450/month (offset by reduced engineering maintenance of custom system). Migration plan: 3 sprints to move 47 existing flags." },
  { agent: "architect", content: "Decision record DR-046: Switch from SendGrid to Amazon SES for transactional emails. Projected savings: $3,400/month. SES deliverability tested at 99.7% (vs SendGrid 99.4%). Implementation: Marcus leading, parallel sending period of 2 weeks, then full cutover." },
  { agent: "architect", content: "Decision record DR-047: Implement database connection pooling with PgBouncer in transaction mode. Rationale: current connection count hitting 80% of RDS max (500). PgBouncer reduces effective connections by 10x. Configuration: max 50 client connections per service, max 100 server connections total." },

  // === Bug Reports & Incidents ===
  { agent: "incident-bot", content: "Incident INC-2026-031 (P1, resolved): Production database CPU spiked to 98% for 22 minutes on March 15. Root cause: missing index on orders.customer_id column causing full table scan. Resolution: added B-tree index, query time dropped from 4.2s to 3ms. Post-mortem action: monthly slow query audit." },
  { agent: "incident-bot", content: "Incident INC-2026-035 (P2, resolved): Search service returned stale results for 3 hours on March 22. Root cause: Elasticsearch cluster rebalancing after node replacement caused index refresh to pause. Resolution: configured minimum_master_nodes=2, added monitoring for refresh lag." },
  { agent: "incident-bot", content: "Incident INC-2026-038 (P2, open): OAuth token refresh fails for 3% of iOS users. Root cause identified: race condition when multiple browser tabs try to refresh the token simultaneously. Both tabs invalidate the old token, second refresh fails. Fix in Sprint 23 — Sarah implementing token family locking." },
  { agent: "incident-bot", content: "Incident INC-2026-041 (P3, open): Analytics dashboard loading time increased from 1.2s to 4.8s. Root cause: MongoDB aggregation pipeline not using indexes after schema migration. Jake creating compound index on {event_type, timestamp, user_id}. ETA: Sprint 24 day 3." },
  { agent: "incident-bot", content: "Incident INC-2026-044 (P1, resolved): Payment service double-charged 12 customers on April 2. Root cause: Stripe webhook handler wasn't idempotent — retry after timeout created duplicate charges. Resolution: added idempotency keys using order_id + event_type. Refunded all affected customers within 2 hours." },
  { agent: "incident-bot", content: "Incident INC-2026-047 (P3, open): Memory leak in notification service — pods restart every 18 hours due to OOM. Suspected cause: Firebase SDK not releasing listeners for inactive users. Marcus adding heap dump analysis to next sprint. Workaround: increased pod memory limit from 512MB to 768MB." },

  // === Performance Metrics ===
  { agent: "monitoring", content: "API Performance (March 2026): Average response time 47ms (p50), 125ms (p95), 340ms (p99). Error rate: 0.12%. Availability: 99.97%. Total requests served: 127M. Peak traffic: 4,200 req/s during Tuesday sales event." },
  { agent: "monitoring", content: "Database Performance (March 2026): PostgreSQL — avg query time 3.2ms, connections avg 180/500, replication lag <10ms. Redis — hit rate 87%, memory usage 2.1GB/4GB, avg latency 0.4ms. MongoDB — avg query time 12ms, working set 8GB." },
  { agent: "monitoring", content: "Frontend Performance (March 2026): Lighthouse scores — Performance 92, Accessibility 88, Best Practices 95, SEO 97. Core Web Vitals — LCP 1.8s, FID 45ms, CLS 0.05. Bundle size: 387KB gzipped (target <400KB)." },
  { agent: "monitoring", content: "Mobile App Performance (March 2026): Cold start time 1.4s iOS, 2.1s Android. API response time perceived: 200ms (using optimistic UI). Crash rate: 0.8% iOS, 1.2% Android. App Store rating: 4.6 stars (12,847 ratings)." },
  { agent: "monitoring", content: "CI/CD Pipeline Metrics (March 2026): Average build time 14 min. Deploy frequency: 4.2/day. Lead time for changes: 2.3 days. Change failure rate: 3.8%. Mean time to recovery: 28 minutes. All well within DORA Elite metrics." },
  { agent: "monitoring", content: "Cost Report (March 2026): Total AWS bill $18,420. Breakdown — EKS compute $7,200, RDS $4,100, ElastiCache $1,200, S3+CloudFront $2,800, Data transfer $1,400, Other $1,720. YoY per-request cost reduced by 34% due to optimization initiatives." },

  // === Customer/Business Context ===  
  { agent: "product-owner", content: "Enterprise customer Acme Corp (ARR $240K) requesting SAML SSO by end of Q2. They've been on a trial extension since February. Sarah estimates 3 weeks of work for full SAML implementation. Blocking $500K pipeline if delayed." },
  { agent: "product-owner", content: "Q1 2026 business metrics: MRR $1.2M (up 18% QoQ), 2,847 paying customers, churn rate 2.3% (down from 3.1% in Q4 2025). Top feature requests: API key management UI (247 votes), team workspaces (189 votes), webhook management (156 votes)." },
  { agent: "product-owner", content: "Mobile app priority: CEO wants offline mode for Q3 launch to target field workers (estimated 50K new users). Priya's prototype shows it's feasible. Need to hire 1 additional mobile developer. Budget approved." },
  { agent: "product-owner", content: "Competitive analysis (April 2026): Main competitor TechRival launched GraphQL API last month, getting positive developer feedback. Our REST-to-GraphQL migration timeline aligns but we need to accelerate read-only queries to match. They don't have offline mode — our differentiator." },
  { agent: "product-owner", content: "Security audit scheduled for June 2026 by external firm. Need to resolve all open vulnerabilities, complete SAML implementation, and document API security practices. Marcus building security compliance dashboard." },

  // === Code Reviews & Pull Requests ===
  { agent: "code-review-bot", content: "PR #3847 (multi-tenant billing migration) — 47 files changed, +2,340 -890 lines. Review by Sarah: concerns about the organizations table not having created_at/updated_at timestamps. Jake to add. Also suggested using database triggers for tenant isolation instead of application-level checks." },
  { agent: "code-review-bot", content: "PR #3852 (OAuth token fix) — 12 files changed, +340 -125 lines. Review by Alex: approved with minor — suggested adding integration test for concurrent token refresh scenario. Sarah adding Playwright test that opens 5 tabs simultaneously." },
  { agent: "code-review-bot", content: "PR #3861 (webhook retry with exponential backoff) — 8 files changed, +520 -45 lines. Review by Sarah: approved. Clean implementation. Suggested adding circuit breaker for consistently failing endpoints. Marcus to add in follow-up PR." },
  { agent: "code-review-bot", content: "PR #3878 (search v2 migration) — 31 files changed, +1,890 -1,240 lines. Review by Sarah: concerns about backward compatibility. Alex added feature flag to toggle between v1 and v2 search. 3-week parallel operation period before v1 sunset." },
  { agent: "code-review-bot", content: "PR #3891 (GraphQL schema) — 15 files changed, +2,100 -0 lines. Review by Alex: suggested splitting into smaller PRs — queries, mutations, and subscriptions separately. Sarah approved overall schema design. 47 queries, 12 mutations, 5 subscriptions defined." },
  { agent: "code-review-bot", content: "PR #3903 (mobile offline mode v1) — 22 files changed, +3,400 -200 lines. Review by Sarah: impressive work by Priya. SQLite schema mirrors top 20 most-used API endpoints. Sync queue implementation using CRDT approach is clean. Only concern: 15% payload overhead from CRDT metadata." },

  // === Meeting Notes ===
  { agent: "meeting-notes", content: "Architecture review meeting (March 28): Discussed GraphQL migration plan. Sarah presented phased approach — Phase 1 (Q2): read-only queries for mobile. Phase 2 (Q3): mutations for admin dashboard. Phase 3 (Q4): subscriptions for real-time features. Team agreed. Budget: 2 new hires needed for Phase 2." },
  { agent: "meeting-notes", content: "Cost review meeting (April 1): Marcus presented AWS cost optimization results. Saved $7,000/month so far. Next targets: move cold analytics data to S3 Glacier (est. $800/month savings), right-size over-provisioned RDS read replica (est. $600/month savings). CFO approved both initiatives." },
  { agent: "meeting-notes", content: "Security standup (April 3): Reviewed 3 open items from pen test. Item 1 (medium): CORS policy too permissive on staging — Marcus fixed same day. Item 2 (low): Missing rate limiting on password reset — Sarah adding in Sprint 24. Item 3 (low): API error responses leaking stack traces — Alex fixing." },
  { agent: "meeting-notes", content: "Product roadmap meeting (April 7): CEO priorities for H2 2026 — 1) Mobile offline mode (July launch), 2) Enterprise SAML SSO (May), 3) API key management UI (June), 4) Team workspaces (August). Engineering headcount request: 2 senior developers approved, 1 DevOps approved." },
  { agent: "meeting-notes", content: "Database performance review (April 8): DBA flagged that orders table approaching 100M rows — need partitioning strategy by end of Q2. Options discussed: range partitioning by created_at (monthly), or hash by customer_id. Decided on range partitioning. Jake to implement." },

  // === Dependency & Library Updates ===
  { agent: "dependabot", content: "Critical dependency update required: express@4.21.0 has known ReDoS vulnerability (CVE-2026-1234). Current version: 4.19.2. Upgrade path tested — no breaking changes. Priority: deploy by end of week." },
  { agent: "dependabot", content: "Major version update available: Next.js 15 released. Current: 14.2.3. Breaking changes: App Router API changes, removed legacy pages directory support, new Image component API. Estimated migration effort: 5 story points. Defer to Sprint 26." },
  { agent: "dependabot", content: "TypeScript 5.5 released with improved inference and const type parameters. Current: 5.3.3. No breaking changes for our codebase. Alex tested — CI passes. Upgrade in Sprint 25 maintenance window." },
  { agent: "dependabot", content: "Elasticsearch client v8.12 available. Current: 8.9.0. New features: improved bulk helper, better TypeScript types. Alex to test compatibility with search v2 migration. Low priority — bundle with search v2 release." },

  // === Analytics & User Behavior ===
  { agent: "analytics", content: "User engagement report (March 2026): DAU 12,400 (up 8%), MAU 48,200 (up 5%). Average session duration: 6.2 minutes. Most used features: search (34%), dashboard (28%), reports (18%), settings (12%), API docs (8%). Feature adoption for new billing: 23% of eligible accounts." },
  { agent: "analytics", content: "API usage report (March 2026): Top endpoints by volume — GET /api/v1/products (42M requests), GET /api/v1/search (18M), POST /api/v1/orders (3.2M), GET /api/v1/users/me (12M). Slowest endpoint: POST /api/v1/reports/generate (avg 2.8s, p99 8.4s) — uses MongoDB aggregation." },
  { agent: "analytics", content: "Conversion funnel (March 2026): Landing → Signup: 4.2%, Signup → Activation: 67%, Activation → First Purchase: 31%, First Purchase → Repeat: 58%. Biggest drop-off: signup to activation. Product team investigating onboarding flow improvements." },
  { agent: "analytics", content: "Error rate analysis (March 2026): Top errors — 429 Too Many Requests (0.04%, mostly API abuse), 500 Internal Server Error (0.08%, 60% from analytics aggregation timeout), 404 Not Found (0.03%, stale bookmarks after URL migration). Total error budget consumed: 3% of 0.1% SLO." },

  // === Additional random knowledge ===
  { agent: "architect", content: "Database connection pooling configuration: PgBouncer in transaction mode. Each service gets max 50 client connections, server-side pool of 100. Prepared statements disabled in transaction mode — using simple query protocol. Connection timeout: 10 seconds, idle timeout: 300 seconds." },
  { agent: "devops", content: "Kubernetes resource limits: API gateway (500m CPU, 512MB), auth service (250m, 256MB), payment service (500m, 512MB), notification service (250m, 768MB — increased due to memory leak), analytics (1000m, 1GB), search (1000m, 2GB), file storage (250m, 256MB), admin dashboard (250m, 256MB)." },
  { agent: "architect", content: "Webhook retry strategy: exponential backoff with jitter. Intervals: 1s, 5s, 30s, 2min, 10min, 1hr, 6hr, 24hr. After 8 failures → dead letter queue. DLQ retention: 30 days. Dashboard for manual retry of DLQ items. Currently 47 items in DLQ (oldest: 12 days, endpoint consistently timing out)." },
  { agent: "scrum-master", content: "Team velocity trends (last 8 sprints): 34, 36, 38, 35, 42, 36, 40, 38. Average: 37.4 story points. Standard deviation: 2.6. Sprint commitment accuracy: 87%. Main velocity variability cause: unplanned incident response (avg 1.5 days per sprint)." },
  { agent: "hr-system", content: "Team skill matrix: Sarah (distributed systems: expert, security: expert, GraphQL: intermediate). Alex (search: expert, AWS: advanced, TypeScript: expert). Priya (React: expert, mobile: advanced, accessibility: expert). Jake (Python: intermediate, TypeScript: learning, databases: intermediate). Marcus (Terraform: expert, Kubernetes: expert, AWS: expert). Lisa (testing: expert, Playwright: expert, performance: advanced)." },
  { agent: "product-owner", content: "Support ticket analysis (March 2026): Total tickets 847. Categories — billing issues (23%), API questions (31%), bug reports (18%), feature requests (15%), account management (13%). Average resolution time: 4.2 hours. CSAT score: 4.1/5. Top complaint: lack of self-serve API key management." },
  { agent: "monitoring", content: "Service mesh telemetry (March 2026): Inter-service calls per minute — API Gateway→Auth: 2,400, API Gateway→Search: 1,800, API Gateway→Payment: 400, Payment→Notification: 380, Analytics→PostgreSQL: 12,000. Highest latency: Payment→Stripe external call avg 340ms." },
  { agent: "architect", content: "Data retention policies: User data — retained while account active + 90 days after deletion request (GDPR compliance). Analytics events — 13 months rolling window then archived to S3 Glacier. Logs — 30 days in CloudWatch, 90 days in S3, then deleted. Backups — 30 days for RDS, 7 days for Redis." },
  { agent: "incident-bot", content: "On-call report (March 2026): Total pages: 14. P1: 2 (database CPU spike, payment double-charge). P2: 5 (search stale results, 2x deployment rollbacks, memory leak notification, slow dashboard). P3: 7 (various). Average response time: 4 minutes. All P1s resolved within SLA." },
  { agent: "devops", content: "Deployment log (March 2026): Total deployments: 89 (staging), 62 (production). Rollbacks: 2 (both due to unexpected ES query performance degradation). Canary deployments enabled for payment and auth services. Feature flags used for 12 deployments." },
  { agent: "analytics", content: "A/B test results (March 2026): New checkout flow (variant B) showed 12% higher conversion rate with p-value 0.003. Shipping to all users in Sprint 25. Dark mode toggle test inconclusive — extending by 2 more weeks. New search ranking algorithm showing 5% higher click-through rate." },
  { agent: "product-owner", content: "Enterprise pipeline (April 2026): 8 enterprise deals in negotiation totaling $1.8M ARR. Top blockers: 4 need SAML SSO, 2 need audit logging, 1 needs data residency (EU), 1 needs custom SLA. SAML is highest priority — blocking $740K of pipeline." },
  { agent: "monitoring", content: "Storage utilization (April 2026): PostgreSQL — 240GB of 500GB (48%). Redis — 2.1GB of 4GB (52%). MongoDB — 45GB of 100GB (45%). S3 — 2.3TB total (user uploads 1.8TB, backups 400GB, logs 100GB). ElastiCache — 6 nodes at 65% memory utilization." },
  { agent: "scrum-master", content: "Sprint 25 day 1: Team kickoff. Jake nervous about multi-currency payment implementation — Alex offering to pair-program. CRDT-based sync for mobile is the biggest risk item. Marcus starting SES migration cutover. Lisa setting up mobile testing lab with 8 physical devices." },
  { agent: "scrum-master", content: "Sprint 25 day 4: Multi-currency hitting Stripe API inconsistencies between countries — Jake documented 7 edge cases. Priya's CRDT sync passing 90% of test cases, remaining 10% are multi-device simultaneous edit scenarios. SES migration: all transactional emails now dual-sending through both providers." },
  { agent: "scrum-master", content: "Sprint 25 day 6: Jake found a Stripe community workaround for 5 of 7 currency edge cases. Remaining 2 need manual mapping table. Priya fixed multi-device sync by adding vector clocks alongside CRDTs. SES cutover scheduled for Monday. Lisa completed mobile device matrix testing — found 2 UI issues on older Android devices." },
  { agent: "architect", content: "Tech debt inventory (April 2026): Total items: 34. Critical: 3 (express vulnerability, PgBouncer prepared statement issue, N+1 query in order listing). High: 8. Medium: 15. Low: 8. Estimated total effort: 47 story points. Plan: dedicate 20% of each sprint to tech debt reduction." },
  { agent: "meeting-notes", content: "All-hands engineering meeting (April 9): CTO announced H2 priorities. 1) Scale to 100K DAU (from 12.4K). 2) SOC 2 Type II certification. 3) Multi-region deployment (EU). 4) AI-powered search and recommendations. Headcount increasing from 7 to 10 engineers by August." },
  { agent: "monitoring", content: "SLA report (Q1 2026): Overall availability 99.97% (target 99.95%). API response time p95: 125ms (target <200ms). Error rate: 0.12% (target <0.5%). Uptime by service — API Gateway 99.99%, Auth 99.98%, Payment 99.95%, Search 99.93%, Analytics 99.91%. Search and Analytics below individual 99.95% target." },
  { agent: "devops", content: "Container image inventory: 12 unique images, 847 total versions in ECR. Lifecycle policy: keep last 10 tagged versions + any version deployed in last 30 days. Monthly ECR cost: $340. Image scan results: 0 critical, 3 medium (all in node:20-alpine base — upstream tracking)." },
  { agent: "product-owner", content: "Customer interview summary (April 2026): Interviewed 12 enterprise prospects. Common needs: SSO (100%), audit logging (83%), custom domains (67%), dedicated support (58%), data export (50%), API rate limit increases (42%). Least requested: white-label (8%), on-premise deployment (17%)." },
];

async function seed() {
  console.log(`\nSeeding ${memories.length} memories...\n`);
  let ok = 0, fail = 0;
  for (let i = 0; i < memories.length; i++) {
    const m = memories[i];
    try {
      const resp = await fetch(`${API}/memory/write`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: m.content,
          volume_id: VOLUME,
          agent: m.agent,
        }),
      });
      if (resp.ok) {
        ok++;
        if (ok % 10 === 0) process.stdout.write(`  ${ok}/${memories.length} seeded\r`);
      } else {
        fail++;
        const err = await resp.text();
        console.error(`  [FAIL] #${i}: ${err.slice(0, 80)}`);
      }
    } catch (e: any) {
      fail++;
      console.error(`  [ERR] #${i}: ${e.message}`);
    }
  }
  console.log(`\nDone: ${ok} seeded, ${fail} failed (out of ${memories.length})`);
}

seed();

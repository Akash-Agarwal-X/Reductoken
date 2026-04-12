#!/usr/bin/env bash
set -euo pipefail

# ─── Reductoken GCP Deploy Script ───────────────────
# Usage:
#   1. First time:  ./deploy.sh create
#   2. Deploy code: ./deploy.sh deploy
#   3. SSH into VM: ./deploy.sh ssh
#   4. View logs:   ./deploy.sh logs
#   5. Tear down:   ./deploy.sh destroy

PROJECT_ID=$(gcloud config get-value project 2>/dev/null)
ZONE="us-central1-a"
INSTANCE="reductoken-vm"
MACHINE="e2-standard-2"   # 2 vCPU, 8 GB RAM — handles embedding model
REPO_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
log() { echo -e "${GREEN}[RT]${NC} $1"; }
warn() { echo -e "${YELLOW}[RT]${NC} $1"; }
err() { echo -e "${RED}[RT]${NC} $1" >&2; }

# ── Create GCE VM ────────────────────────────────────
cmd_create() {
  log "Creating GCE instance: ${INSTANCE} (${MACHINE}) in ${ZONE}..."

  gcloud compute instances create "$INSTANCE" \
    --zone="$ZONE" \
    --machine-type="$MACHINE" \
    --image-family=ubuntu-2204-lts \
    --image-project=ubuntu-os-cloud \
    --boot-disk-size=30GB \
    --boot-disk-type=pd-balanced \
    --tags=http-server,https-server \
    --metadata=startup-script='#!/bin/bash
      apt-get update -y
      apt-get install -y docker.io docker-compose-plugin git
      systemctl enable docker
      systemctl start docker
      usermod -aG docker $(logname 2>/dev/null || echo ubuntu)
    '

  # Open port 80
  gcloud compute firewall-rules create allow-http-reductoken \
    --allow=tcp:80 \
    --target-tags=http-server \
    --description="Allow HTTP for Reductoken" 2>/dev/null || true

  log "Waiting for VM to be ready..."
  sleep 30

  EXTERNAL_IP=$(gcloud compute instances describe "$INSTANCE" \
    --zone="$ZONE" --format='get(networkInterfaces[0].accessConfigs[0].natIP)')

  log "VM created! External IP: ${EXTERNAL_IP}"
  log "Run './deploy.sh deploy' to push code and start services."
  echo ""
  warn "Update .env.production: CLIENT_ORIGIN=http://${EXTERNAL_IP}"
}

# ── Deploy code to VM ────────────────────────────────
cmd_deploy() {
  log "Syncing project to VM..."

  # Create tarball excluding unnecessary files
  cd "$REPO_DIR"
  tar czf /tmp/reductoken-deploy.tar.gz \
    --exclude=node_modules \
    --exclude=.git \
    --exclude=mongo_data \
    --exclude=dist \
    --exclude=.env \
    --exclude='*.tar.gz' \
    .

  # Copy to VM
  gcloud compute scp /tmp/reductoken-deploy.tar.gz "$INSTANCE":~ --zone="$ZONE"

  # Copy .env
  if [[ -f "$REPO_DIR/.env.production" ]]; then
    gcloud compute scp "$REPO_DIR/.env.production" "$INSTANCE":~/.env --zone="$ZONE"
    log "Copied .env.production → .env"
  else
    warn "No .env.production found — create one from the template!"
  fi

  # Deploy on VM
  gcloud compute ssh "$INSTANCE" --zone="$ZONE" --command='
    set -e
    mkdir -p ~/reductoken && cd ~/reductoken
    tar xzf ~/reductoken-deploy.tar.gz
    cp ~/.env .env 2>/dev/null || true

    echo "[RT] Building containers (this may take a few minutes on first run)..."
    docker compose -f docker-compose.prod.yml build
    docker compose -f docker-compose.prod.yml up -d

    echo "[RT] Waiting for services..."
    sleep 15
    docker compose -f docker-compose.prod.yml ps
    echo ""
    echo "[RT] Health check:"
    curl -sf http://localhost/api/health || echo "API not ready yet — check logs with: docker compose -f docker-compose.prod.yml logs api"
  '

  EXTERNAL_IP=$(gcloud compute instances describe "$INSTANCE" \
    --zone="$ZONE" --format='get(networkInterfaces[0].accessConfigs[0].natIP)')

  echo ""
  log "Deployed! Access at: http://${EXTERNAL_IP}"
}

# ── SSH into VM ──────────────────────────────────────
cmd_ssh() {
  gcloud compute ssh "$INSTANCE" --zone="$ZONE"
}

# ── View logs ────────────────────────────────────────
cmd_logs() {
  SERVICE="${2:-}"
  gcloud compute ssh "$INSTANCE" --zone="$ZONE" --command="
    cd ~/reductoken
    docker compose -f docker-compose.prod.yml logs ${SERVICE} --tail 100 -f
  "
}

# ── Destroy VM ───────────────────────────────────────
cmd_destroy() {
  warn "This will delete the VM and all data!"
  read -p "Are you sure? (y/N) " -n 1 -r
  echo
  if [[ $REPLY =~ ^[Yy]$ ]]; then
    gcloud compute instances delete "$INSTANCE" --zone="$ZONE" --quiet
    log "VM deleted."
  fi
}

# ── Redeploy (quick update) ─────────────────────────
cmd_redeploy() {
  log "Quick redeploy (rebuild changed containers)..."
  cmd_deploy
}

# ── Status ───────────────────────────────────────────
cmd_status() {
  EXTERNAL_IP=$(gcloud compute instances describe "$INSTANCE" \
    --zone="$ZONE" --format='get(networkInterfaces[0].accessConfigs[0].natIP)' 2>/dev/null || echo "not found")
  log "Instance: ${INSTANCE} | IP: ${EXTERNAL_IP}"
  gcloud compute ssh "$INSTANCE" --zone="$ZONE" --command="
    cd ~/reductoken 2>/dev/null && docker compose -f docker-compose.prod.yml ps 2>/dev/null || echo 'Not deployed yet'
  "
}

# ── Main ─────────────────────────────────────────────
case "${1:-help}" in
  create)  cmd_create ;;
  deploy)  cmd_deploy ;;
  ssh)     cmd_ssh ;;
  logs)    cmd_logs "$@" ;;
  status)  cmd_status ;;
  destroy) cmd_destroy ;;
  redeploy) cmd_redeploy ;;
  *)
    echo "Usage: ./deploy.sh <command>"
    echo ""
    echo "Commands:"
    echo "  create   - Create GCE VM (first time only)"
    echo "  deploy   - Push code & start services"
    echo "  redeploy - Quick update (same as deploy)"
    echo "  ssh      - SSH into the VM"
    echo "  logs     - View all logs (or: logs api, logs frontend)"
    echo "  status   - Check VM and container status"
    echo "  destroy  - Delete the VM"
    ;;
esac

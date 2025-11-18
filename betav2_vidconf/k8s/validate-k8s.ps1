param()

$ErrorActionPreference = "Stop"

Write-Host "=== Kubernetes Validation Script (Docker Desktop, with DB Persistence) ===" -ForegroundColor Cyan

# ---------------------------
# 1. Check kubectl available
# ---------------------------
Write-Host "Checking kubectl..."
try {
    kubectl version --client | Out-Null
}
catch {
    Write-Error "kubectl not found in PATH"; exit 1
}

# ---------------------------
# 2. Ensure namespace exists
# ---------------------------
$ns = "intergenconnect"
Write-Host "`nEnsuring namespace '$ns' exists..."

try {
    kubectl get namespace $ns 2>$null | Out-Null
    Write-Host "Namespace already exists."
}
catch {
    Write-Host "Namespace not found. Creating..."
    kubectl create namespace $ns
}

# ---------------------------
# 3. Recreate secret from .env
# ---------------------------
if (!(Test-Path ".env")) {
    Write-Error ".env file missing in repo root!"; exit 1
}

Write-Host "`nCreating secret intergenconnect-env from .env..."
kubectl delete secret intergenconnect-env -n $ns --ignore-not-found | Out-Null
kubectl create secret generic intergenconnect-env --from-env-file=.env -n $ns
Write-Host "Secret created."

# ---------------------------
# 4. Recreate ConfigMap for init.sql (non-destructive to existing data)
# ---------------------------
if (!(Test-Path "db\init.sql")) {
    Write-Error "db/init.sql not found!"; exit 1
}

Write-Host "`nCreating ConfigMap db-init-sql..."
kubectl delete configmap db-init-sql -n $ns --ignore-not-found | Out-Null
kubectl create configmap db-init-sql --from-file=db\init.sql -n $ns
Write-Host "ConfigMap created."

# ---------------------------
# 5. Apply Kubernetes manifests (Deployments, Services, PVCs, Job spec)
# ---------------------------
Write-Host "`nApplying k8s manifests..."
kubectl apply -f k8s\
Write-Host "Manifests applied."

# ---------------------------
# 6. Wait for deployments to be Ready
# ---------------------------
Write-Host "`nWaiting for deployments to become Ready..."

$deployments = kubectl get deploy -n $ns --no-headers 2>$null | ForEach-Object { $_.Split()[0] }

if (-not $deployments) {
    Write-Warning "No deployments found in namespace $ns. Check k8s manifests."
} else {
    foreach ($d in $deployments) {
        Write-Host "Waiting for deployment: $d..."
        kubectl rollout status deploy/$d -n $ns --timeout=180s
    }
    Write-Host "All deployments rolled out (or timeout reached where noted)."
}

# ---------------------------
# 7. Ensure DB init Job exists and wait for it (FIRST RUN ONLY)
# ---------------------------
Write-Host "`nEnsuring DB init Job exists..."

# The manifest for db-init is already included in k8s/, so apply it explicitly
kubectl apply -f k8s/db-init-job.yaml -n $ns | Out-Null

Write-Host "Waiting for DB init Job to complete (if not already completed)..."
try {
    kubectl wait --for=condition=complete job/db-init -n $ns --timeout=180s
    Write-Host "DB init job is complete (either from this run or previous runs)." -ForegroundColor Green
}
catch {
    Write-Warning "DB init job did not report 'complete' in time. Check logs with:"
    Write-Warning "  kubectl logs job/db-init -n $ns"
}

# IMPORTANT:
# We do NOT delete or recreate the db-init job here.
# This means:
#  - First time: job runs, seeds DB into the PVC.
#  - Later runs: job is already 'Completed', DB data in PVC is reused.

# ---------------------------
# 8. Port-forward gateway
# ---------------------------
Write-Host "`nStarting port-forward to gateway on localhost:8080..."
Start-Process powershell -ArgumentList "kubectl port-forward svc/gateway 8080:80 -n $ns" -WindowStyle Minimized
Start-Sleep -Seconds 3

# ---------------------------
# 9. Test endpoint
# ---------------------------
Write-Host "`nTesting http://localhost:8080/api/config/ice ..."
try {
    $result = Invoke-WebRequest -Uri "http://localhost:8080/api/config/ice" -UseBasicParsing -TimeoutSec 10
    Write-Host "Gateway test successful (status $($result.StatusCode))" -ForegroundColor Green
}
catch {
    Write-Warning "Gateway test failed. Try opening http://localhost:8080 manually and check gateway/service logs."
}

Write-Host "`n=== Validation complete (DB is persisted via PVC) ===" -ForegroundColor Cyan

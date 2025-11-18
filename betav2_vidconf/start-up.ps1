Write-Host "=== Start-up & Run IntergenConnect Full Pipeline ===" -ForegroundColor Cyan

# 1. Create namespace
Write-Host "`n[1/3] Creating namespace..."
kubectl apply -f .\k8s\00-namespace.yaml

# 2. Build images
Write-Host "`n[2/3] Building Docker images..."
.\k8s\build-images.ps1

# 3. Validate & deploy
Write-Host "`n[3/3] Deploying and validating Kubernetes setup..."
.\k8s\validate-k8s.ps1

Write-Host "`n=== All steps completed! ===" -ForegroundColor Green
Write-Host "Building Docker images for intergenconnect project..." -ForegroundColor Cyan

# IMPORTANT: run this from the repo root where 'services' and 'frontend' folders exist.

Write-Host "`n=== Building auth-service ==="
docker build -t "intergenconnect/auth-service:local" ".\services\auth"

Write-Host "`n=== Building profile-service ==="
docker build -t "intergenconnect/profile-service:local" ".\services\profile"

Write-Host "`n=== Building matching-service ==="
docker build -t "intergenconnect/matching-service:local" ".\services\matching"

Write-Host "`n=== Building session-service ==="
docker build -t "intergenconnect/session-service:local" ".\services\sessions"

Write-Host "`n=== Building signaling-service ==="
docker build -t "intergenconnect/signaling-service:local" ".\services\signaling"

Write-Host "`n=== Building notifications-service ==="
docker build -t "intergenconnect/notifications-service:local" ".\services\notifications"

Write-Host "`n=== Building admin-service ==="
docker build -t "intergenconnect/admin-service:local" ".\services\admin"

Write-Host "`n=== Building availability-service ==="
docker build -t "intergenconnect/availability-service:local" ".\services\availability"

Write-Host "`n=== Building game-service ==="
docker build -t "intergenconnect/game-service:local" ".\services\game"

Write-Host "`n=== Building frontend ==="
docker build -t "intergenconnect/frontend:local" ".\frontend"

Write-Host "`n=== Building gateway ==="
docker build -t "intergenconnect/gateway:local" ".\services\gateway"

Write-Host "`nAll images built (or attempted) for intergenconnect." -ForegroundColor Green

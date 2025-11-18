# Running this project on Docker Desktop Kubernetes (local)

This README explains how to run the repo on Docker Desktop's built-in Kubernetes (context: `docker-desktop`). The manifests live in `k8s/` and target the `intergenconnect` namespace. Images are expected to be built locally and tagged `intergenconnect/<service>:local`.

Quick steps

1. Build images locally (Docker Desktop uses the local Docker daemon):

   - Services (from repo root):
     - `docker build -t intergenconnect/auth-service:local -f services/auth/Dockerfile services` 
     - `docker build -t intergenconnect/profile-service:local -f services/profile/Dockerfile services`
     - `docker build -t intergenconnect/matching-service:local -f services/matching/Dockerfile services`
     - `docker build -t intergenconnect/session-service:local -f services/sessions/Dockerfile services`
     - `docker build -t intergenconnect/signaling-service:local -f services/signaling/Dockerfile services`
     - `docker build -t intergenconnect/notifications-service:local -f services/notifications/Dockerfile services`
     - `docker build -t intergenconnect/admin-service:local -f services/admin/Dockerfile services`
     - `docker build -t intergenconnect/availability-service:local -f services/availability/Dockerfile services`
     - `docker build -t intergenconnect/game-service:local -f services/game/Dockerfile services`
     - `docker build -t intergenconnect/gateway:local -f services/gateway/Dockerfile services/gateway`
     - `docker build -t intergenconnect/frontend:local -f frontend/Dockerfile frontend`

   You can script these builds. For local development it's fine to rebuild only the services you change.

2. Create the namespace and secret (two options):

   - Apply the included secret manifest (we included a manifest `k8s/01-secret-env.yaml` which contains values from the repo `.env`):
     - `kubectl apply -f k8s/00-namespace.yaml`
     - `kubectl apply -f k8s/01-secret-env.yaml`

   - OR create the secret directly from the repo `.env` (recommended so secrets don't live in Git):
     - `kubectl apply -f k8s/00-namespace.yaml`
     - `kubectl create secret generic intergenconnect-env --from-env-file=.env -n intergenconnect`

3. Create the db-init ConfigMap from the file (the Job mounts this):

   - `kubectl create configmap db-init-sql --from-file=db/init.sql -n intergenconnect`

4. Deploy all manifests:

   - `kubectl apply -f k8s/`

5. Run the DB init Job (it will wait for Postgres and then apply the SQL):

   - `kubectl apply -f k8s/db-init-job.yaml`

6. Test locally:

   - Port-forward the gateway and open the UI:
     - `kubectl port-forward svc/gateway 8080:80 -n intergenconnect`
     - Visit `http://localhost:8080`

Notes

- The manifests use ephemeral storage (emptyDir) for Postgres/Redis to keep the setup simple for local development. If you want persisted data, replace the `emptyDir` with a `PersistentVolumeClaim`.
- The TURN container (coturn) runs with command-line args expanded at runtime using environment variables from the secret.
- Services use the same internal hostnames as docker-compose (e.g. `auth-service`, `session-service`, `postgres`, `redis`, `turn`).

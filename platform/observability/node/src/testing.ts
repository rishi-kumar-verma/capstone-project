// Testcontainers helpers for Node.js tests: import from "@brokerflow/observability/testing" in tests only.
// The container libraries are dev dependencies and are loaded lazily, so production code never needs them.
//
// Tests need a Docker-compatible API (Podman's machine locally, Docker in CI).
// SKIP_CONTAINER_TESTS=true skips them instead; CI never sets it.

/** True when container-backed tests should be skipped. */
export const containersDisabled = process.env.SKIP_CONTAINER_TESTS === "true";

// Ryuk, Testcontainers' reaper, needs Docker's "bridge" network, which rootless Podman lacks.
// Each helper stops its container on cleanup, so the reaper is off unless set explicitly.
process.env.TESTCONTAINERS_RYUK_DISABLED ??= "true";

export interface StartedService {
  url: string;
  stop(): Promise<void>;
}

/** Postgres 16 (the stack's version) with a superuser `postgres`. */
export async function startPostgres(): Promise<StartedService> {
  const { PostgreSqlContainer } = await import("@testcontainers/postgresql");
  const { Wait } = await import("testcontainers");
  const container = await new PostgreSqlContainer("docker.io/library/postgres:16-alpine")
    // The module also checks the port from inside the container via exec, which hangs over
    // Podman's Windows pipe. Its pg_isready health check already proves the server accepts connections.
    .withWaitStrategy(Wait.forHealthCheck())
    .withDatabase("brokerflow")
    .withUsername("postgres")
    .withPassword("test")
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

/** Redis 7 (the stack's version), no password. */
export async function startRedis(): Promise<StartedService> {
  const { RedisContainer } = await import("@testcontainers/redis");
  const container = await new RedisContainer("docker.io/library/redis:7-alpine").start();
  return { url: container.getConnectionUrl(), stop: async () => void (await container.stop()) };
}

/** The stack's MinIO image. Bitnami's legacy build runs as a non-root user (uid 1001). */
export const MINIO_IMAGE = "docker.io/bitnamilegacy/minio:2025.7.23-debian-12-r5";

export interface StartedObjectStorage {
  endPoint: string;
  port: number;
  accessKey: string;
  secretKey: string;
  stop(): Promise<void>;
}

/** MinIO with no buckets; tests create the ones they need. */
export async function startMinio(): Promise<StartedObjectStorage> {
  const { GenericContainer, Wait } = await import("testcontainers");
  const accessKey = "test-access-key";
  const secretKey = "test-secret-key";
  const container = await new GenericContainer(MINIO_IMAGE)
    .withEnvironment({ MINIO_ROOT_USER: accessKey, MINIO_ROOT_PASSWORD: secretKey })
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp("/minio/health/ready", 9000))
    .start();
  return {
    endPoint: container.getHost(),
    port: container.getMappedPort(9000),
    accessKey,
    secretKey,
    stop: async () => void (await container.stop()),
  };
}

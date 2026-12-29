import dns from "node:dns";
import net from "node:net";
import { neon, neonConfig, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import {
  drizzle as drizzlePool,
  type NeonDatabase,
} from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

// Prefer IPv4 and increase Node's Happy Eyeballs attempt timeout for cross-continent TLS to us-east-2
dns.setDefaultResultOrder("ipv4first");
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === "function") {
  net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
}

const originalLookup = dns.lookup.bind(dns);

// Dedicated public DNS fallback resolver when local router DNS returns EAI_AGAIN
const neonDnsResolver = new dns.promises.Resolver({
  timeout: 2500,
  tries: 2,
});
try {
  neonDnsResolver.setServers(["8.8.8.8", "1.1.1.1", "8.8.4.4", "1.0.0.1"]);
} catch {
  // Ignore if DNS servers cannot be set
}

const DNS_CACHE_TTL_MS = 10 * 60 * 1000;
const neonDnsCache = new Map<string, { ips: string[]; expiresAt: number }>();
const neonDnsInflight = new Map<string, Promise<string[]>>();

function lookupViaOs(hostname: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("OS_DNS_TIMEOUT"));
    }, 2500);

    originalLookup(
      hostname,
      { family: 4, all: true },
      (err, addresses) => {
        clearTimeout(timer);
        if (err) {
          reject(err);
          return;
        }
        if (Array.isArray(addresses) && addresses.length > 0) {
          resolve(addresses.map((a) => (typeof a === "string" ? a : a.address)));
        } else if (typeof addresses === "string") {
          resolve([addresses]);
        } else {
          reject(new Error("EMPTY_DNS_RESULT"));
        }
      }
    );
  });
}

function sortNeonIps(ips: string[]): string[] {
  return [...ips].sort((a, b) =>
    a.startsWith("3.") === b.startsWith("3.")
      ? 0
      : a.startsWith("3.")
        ? -1
        : 1
  );
}

async function resolveNeonHost(hostname: string): Promise<string[]> {
  const now = Date.now();
  const cached = neonDnsCache.get(hostname);
  if (cached && cached.expiresAt > now) {
    return cached.ips;
  }

  const inflight = neonDnsInflight.get(hostname);
  if (inflight) {
    return inflight;
  }

  const promise = (async () => {
    // 1. Try fast OS DNS cache first (2.5s cap)
    try {
      const osIps = await lookupViaOs(hostname);
      if (osIps.length > 0) {
        const sorted = sortNeonIps(osIps);
        neonDnsCache.set(hostname, {
          ips: sorted,
          expiresAt: Date.now() + DNS_CACHE_TTL_MS,
        });
        return sorted;
      }
    } catch {
      // Fall through to c-ares public DNS resolver
    }

    // 2. Fallback to c-ares public DNS (8.8.8.8 / 1.1.1.1)
    try {
      const resolverIps = await neonDnsResolver.resolve4(hostname);
      if (resolverIps.length > 0) {
        const sorted = sortNeonIps(resolverIps);
        neonDnsCache.set(hostname, {
          ips: sorted,
          expiresAt: Date.now() + DNS_CACHE_TTL_MS,
        });
        return sorted;
      }
    } catch {
      // If cached stale IPs exist, return them
      if (cached?.ips?.length) {
        return cached.ips;
      }
    }

    throw new Error(`Unable to resolve Neon host: ${hostname}`);
  })().finally(() => {
    neonDnsInflight.delete(hostname);
  });

  neonDnsInflight.set(hostname, promise);
  return promise;
}

const globalForDns = globalThis as unknown as {
  __neonDnsPatched?: boolean;
};

const shouldEnableNeonDnsFallback =
  process.env.NEON_DNS_FALLBACK === "true" ||
  process.env.NODE_ENV !== "production";

if (shouldEnableNeonDnsFallback && !globalForDns.__neonDnsPatched) {
  globalForDns.__neonDnsPatched = true;

  // @ts-expect-error -- Node dns.lookup has multiple overload signatures
  dns.lookup = function patchedNeonLookup(
    hostname: string,
    options:
      | dns.LookupOptions
      | ((
          err: NodeJS.ErrnoException | null,
          address: string | dns.LookupAddress[],
          family?: number
        ) => void),
    callback?: (
      err: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number
    ) => void
  ) {
    let opts: dns.LookupOptions = {};
    let cb = callback;
    if (typeof options === "function") {
      cb = options;
    } else if (typeof options === "number") {
      opts = { family: options };
    } else if (options && typeof options === "object") {
      opts = options;
    }

    if (typeof hostname === "string" && hostname.endsWith(".neon.tech") && cb) {
      resolveNeonHost(hostname)
        .then((ips) => {
          if (opts.all) {
            cb(
              null,
              ips.map((address) => ({ address, family: 4 }))
            );
          } else {
            cb(null, ips[0], 4);
          }
        })
        .catch(() => {
          originalLookup(hostname, opts, cb);
        });
      return;
    }

    return originalLookup(hostname, opts, cb!);
  };
}

const MAX_FETCH_RETRIES = 4;

neonConfig.fetchFunction = async (
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> => {
  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_FETCH_RETRIES; attempt++) {
    try {
      const response = await fetch(input, init);
      if (
        response.status >= 502 &&
        response.status <= 504 &&
        attempt < MAX_FETCH_RETRIES - 1
      ) {
        await new Promise((resolve) =>
          setTimeout(resolve, 250 * (attempt + 1))
        );
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_FETCH_RETRIES - 1) {
        await new Promise((resolve) =>
          setTimeout(resolve, 250 * (attempt + 1))
        );
      }
    }
  }

  throw lastError;
};

const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) {
  throw new Error(
    "DATABASE_URL environment variable is required to connect to Neon PostgreSQL."
  );
}

const sql = neon(connectionString);
export const db = drizzle(sql, { schema });

if (
  typeof globalThis.WebSocket !== "undefined" &&
  !neonConfig.webSocketConstructor
) {
  neonConfig.webSocketConstructor = globalThis.WebSocket;
}

const globalForPool = globalThis as unknown as {
  __neonTxPool?: Pool;
  __neonTxDb?: NeonDatabase<typeof schema>;
};

export function getTxPool(): Pool {
  if (!globalForPool.__neonTxPool) {
    globalForPool.__neonTxPool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return globalForPool.__neonTxPool;
}

export function getTxDb(): NeonDatabase<typeof schema> {
  if (!globalForPool.__neonTxDb) {
    globalForPool.__neonTxDb = drizzlePool(getTxPool(), { schema });
  }
  return globalForPool.__neonTxDb;
}

export type DbTransaction = Parameters<
  Parameters<NeonDatabase<typeof schema>["transaction"]>[0]
>[0];

/**
 * Runs an interactive PostgreSQL transaction over @neondatabase/serverless Pool.
 * Supports SELECT ... FOR UPDATE row locking, GIST exclusion constraints, and atomic rollbacks.
 */
export async function withTransaction<T>(
  fn: (tx: DbTransaction) => Promise<T>
): Promise<T> {
  const txDb = getTxDb();
  return txDb.transaction(async (tx) => fn(tx));
}

/**
 * Extracts a PostgreSQL SQLSTATE error code (e.g., "23P01" exclusion violation, "23505" unique violation)
 * from Drizzle/Neon error objects (which may wrap the original driver error in `.cause`).
 */
export function extractPgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const err = error as {
    code?: unknown;
    cause?: { code?: unknown; cause?: { code?: unknown } };
  };
  if (typeof err.code === "string") return err.code;
  if (typeof err.cause?.code === "string") return err.cause.code;
  if (typeof err.cause?.cause?.code === "string") return err.cause.cause.code;
  return undefined;
}

export function extractPgConstraintName(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const err = error as {
    constraint?: unknown;
    cause?: { constraint?: unknown; cause?: { constraint?: unknown } };
  };
  if (typeof err.constraint === "string") return err.constraint;
  if (typeof err.cause?.constraint === "string") return err.cause.constraint;
  if (typeof err.cause?.cause?.constraint === "string") {
    return err.cause.cause.constraint;
  }
  return undefined;
}

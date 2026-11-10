import type { AuthOperationOptions, Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";
import { chmodSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname } from "node:path";

export class SqliteCredentialStore implements CredentialStore {
  private readonly db: DatabaseSync;
  private writes: Promise<void> = Promise.resolve();

  constructor(path: string) {
    const directory = dirname(path);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    chmodSync(directory, 0o700);
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=30000;
      CREATE TABLE IF NOT EXISTS credentials(providerId TEXT PRIMARY KEY, credential TEXT NOT NULL);`);
    chmodSync(path, 0o600);
  }

  async read(providerId: string, options?: AuthOperationOptions): Promise<Credential | undefined> {
    options?.signal?.throwIfAborted();
    const row = this.db.prepare("SELECT credential FROM credentials WHERE providerId=?").get(providerId) as
      | { credential: string }
      | undefined;
    options?.signal?.throwIfAborted();
    return row ? this.decode(row.credential) : undefined;
  }

  async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    options?.signal?.throwIfAborted();
    const rows = this.db.prepare("SELECT providerId, credential FROM credentials ORDER BY providerId").all() as {
      providerId: string;
      credential: string;
    }[];
    options?.signal?.throwIfAborted();
    return rows.map(({ providerId, credential }) => ({ providerId, type: this.decode(credential).type }));
  }

  modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    return this.serialize(async () => {
      options?.signal?.throwIfAborted();
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const row = this.db.prepare("SELECT credential FROM credentials WHERE providerId=?").get(providerId) as
          | { credential: string }
          | undefined;
        const current = row ? this.decode(row.credential) : undefined;
        const next = await fn(current);
        options?.signal?.throwIfAborted();
        if (next !== undefined)
          this.db.prepare("INSERT INTO credentials(providerId,credential) VALUES(?,?) ON CONFLICT(providerId) DO UPDATE SET credential=excluded.credential").run(
            providerId,
            JSON.stringify(next),
          );
        this.db.exec("COMMIT");
        return next ?? current;
      } catch (error) {
        try {
          this.db.exec("ROLLBACK");
        } catch {}
        throw error;
      }
    });
  }

  delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    return this.serialize(async () => {
      options?.signal?.throwIfAborted();
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.prepare("DELETE FROM credentials WHERE providerId=?").run(providerId);
        options?.signal?.throwIfAborted();
        this.db.exec("COMMIT");
      } catch (error) {
        try {
          this.db.exec("ROLLBACK");
        } catch {}
        throw error;
      }
    });
  }

  close() {
    this.db.close();
  }

  private decode(value: string): Credential {
    const credential = JSON.parse(value) as Credential;
    if (!credential || typeof credential !== "object" || !["api_key", "oauth"].includes(credential.type))
      throw new Error("Invalid credential record");
    return credential;
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writes.then(operation, operation);
    this.writes = result.then(() => undefined, () => undefined);
    return result;
  }
}

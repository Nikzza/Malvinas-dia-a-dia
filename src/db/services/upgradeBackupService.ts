import { app } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getDatabaseInfo } from "../connection";
import { exportProfilesBackup } from "./profileBackupService";

function versionFile() {
  return path.join(getDatabaseInfo().dataDirectory, "application-version.json");
}

export async function prepareUpgradeBackup(nextVersion: string): Promise<string | null> {
  const { databasePath } = getDatabaseInfo();
  if (!fs.existsSync(databasePath)) return null;

  let previousVersion: string | null = null;
  try {
    const record = JSON.parse(await fs.promises.readFile(versionFile(), "utf8"));
    if (typeof record.version === "string") previousVersion = record.version;
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (previousVersion === nextVersion) return null;

  if (previousVersion && /^\d+\.\d+\.\d+$/.test(previousVersion)) {
    const previous = previousVersion.split(".").map(Number);
    const next = nextVersion.split(".").map(Number);
    const difference = previous.findIndex((part, index) => part !== next[index]);
    if (difference >= 0 && previous[difference] > next[difference]) {
      throw new Error(`Los datos fueron utilizados con la version ${previousVersion}. Instala esa version o una posterior.`);
    }
  }

  // Leer el esquema anterior antes de que initDatabase ejecute migraciones o escriba en la base de datos.
  const sourceDb = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    if (sourceDb.pragma("integrity_check", { simple: true }) !== "ok") {
      throw new Error("La base de datos no supera la verificacion de integridad.");
    }
    const hasProfiles = sourceDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'perfiles'").get();
    if (!hasProfiles) {
      throw new Error("La base de datos es anterior al sistema de perfiles. Exporta los perfiles desde la version anterior antes de actualizar.");
    }
    const count = (sourceDb.prepare("SELECT COUNT(*) AS count FROM perfiles").get() as { count: number }).count;
    if (!count) return null;

    const safePreviousVersion = (previousVersion ?? "anterior").replace(/[^\w.-]/g, "_");
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const destination = path.join(
      app.getPath("documents"), "BackupMapaEventos",
      `Perfiles-${safePreviousVersion}-antes-de-${nextVersion}-${timestamp}-${crypto.randomUUID().slice(0, 8)}.mape`
    );
    await exportProfilesBackup(destination, previousVersion ?? "anterior", sourceDb);
    return destination;
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`No se pudo crear el respaldo previo a la actualizacion. Los datos no se actualizaron. ${detail}`);
  } finally {
    sourceDb.close();
  }
}

export async function recordApplicationVersion(version: string) {
  const destination = versionFile();
  await fs.promises.mkdir(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(temporary, JSON.stringify({ version, updatedAt: new Date().toISOString() }), { flag: "wx" });
    await fs.promises.rename(temporary, destination);
  } finally {
    await fs.promises.unlink(temporary).catch(() => undefined);
  }
}

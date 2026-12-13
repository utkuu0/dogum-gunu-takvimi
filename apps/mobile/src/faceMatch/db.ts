import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import type { MatchItem } from './scanStore';

const DB_NAME = 'face-match.db';

let dbPromise: Promise<SQLiteDatabase> | null = null;

/**
 * Yüz kırpma/hizalama yöntemi her değiştiğinde artır: eski embedding'ler yenileriyle
 * karşılaştırılamaz, tarama önbelleği ve sonuçları silinir.
 */
const SCHEMA_VERSION = 2;

async function openDb(): Promise<SQLiteDatabase> {
  const db = await openDatabaseAsync(DB_NAME);
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS face_references (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      friendId TEXT NOT NULL,
      source TEXT NOT NULL,
      embedding TEXT NOT NULL,
      thumbnail TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS scanned_photos (
      assetId TEXT PRIMARY KEY NOT NULL,
      faceCount INTEGER NOT NULL,
      embeddings TEXT NOT NULL,
      scannedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS scan_summaries (
      friendId TEXT PRIMARY KEY NOT NULL,
      summary TEXT NOT NULL
    );
    -- Eski tek fotoğraflı profiller; yalnızca yeni biçime taşımak için duruyor.
    CREATE TABLE IF NOT EXISTS face_profiles (
      friendId TEXT PRIMARY KEY NOT NULL,
      embedding TEXT NOT NULL,
      updatedAt INTEGER NOT NULL
    );
  `);

  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  if ((row?.user_version ?? 0) < SCHEMA_VERSION) {
    await db.execAsync(`
      DELETE FROM scanned_photos;
      DELETE FROM scan_summaries;
      PRAGMA user_version = ${SCHEMA_VERSION};
    `);
  }
  return db;
}

function getDb(): Promise<SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = openDb().catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

// --- face_references: arkadaş başına bir ya da daha fazla referans yüz (cihaz-local) ---

/** 'profile' arkadaşın profil fotoğrafından, 'extra' kullanıcının sonradan eklediklerinden. */
export type FaceReferenceSource = 'profile' | 'extra';

export interface FaceReference {
  id: number;
  source: FaceReferenceSource;
  embedding: number[];
  thumbnail: string;
}

export async function getFaceReferences(friendId: string): Promise<FaceReference[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: number;
    source: FaceReferenceSource;
    embedding: string;
    thumbnail: string;
  }>(
    'SELECT id, source, embedding, thumbnail FROM face_references WHERE friendId = ? ORDER BY id',
    [friendId]
  );
  return rows.map((row) => ({ ...row, embedding: JSON.parse(row.embedding) as number[] }));
}

export async function addFaceReference(
  friendId: string,
  face: { embedding: number[]; thumbnail: string },
  source: FaceReferenceSource = 'extra'
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT INTO face_references (friendId, source, embedding, thumbnail) VALUES (?, ?, ?, ?)',
    [friendId, source, JSON.stringify(face.embedding), face.thumbnail]
  );
}

/** Profil fotoğrafından gelen referansı değiştirir (null ise kaldırır); ekstralar kalır. */
export async function setProfileReference(
  friendId: string,
  face: { embedding: number[]; thumbnail: string } | null
): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM face_references WHERE friendId = ? AND source = 'profile'", [
    friendId,
  ]);
  await db.runAsync('DELETE FROM face_profiles WHERE friendId = ?', [friendId]);
  if (face) await addFaceReference(friendId, face, 'profile');
  // Yeni yüz için eski tarama sonuçları geçerli değil.
  await deleteScanSummary(friendId);
}

export async function deleteFaceReference(friendId: string, referenceId: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM face_references WHERE id = ?', [referenceId]);
  // Silinen fotoğraf yanlış kişiyse onun eşleşmeleri de ekranda kalmasın.
  await deleteScanSummary(friendId);
}

/** Arkadaş silindiğinde ona ait tüm yüz verisini temizler. */
export async function deleteFaceData(friendId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM face_references WHERE friendId = ?', [friendId]);
  await db.runAsync('DELETE FROM face_profiles WHERE friendId = ?', [friendId]);
  await deleteScanSummary(friendId);
}

export async function hasLegacyProfile(friendId: string): Promise<boolean> {
  const db = await getDb();
  const row = await db.getFirstAsync('SELECT 1 FROM face_profiles WHERE friendId = ?', [friendId]);
  return row !== null;
}

// --- scan_summaries: arkadaş başına son galeri taramasının sonucu ---

export interface ScanSummary {
  scannedAt: number;
  processed: number;
  total: number;
  cancelled: boolean;
  matches: MatchItem[];
}

export async function getScanSummary(friendId: string): Promise<ScanSummary | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ summary: string }>(
    'SELECT summary FROM scan_summaries WHERE friendId = ?',
    [friendId]
  );
  return row ? (JSON.parse(row.summary) as ScanSummary) : null;
}

export async function saveScanSummary(friendId: string, summary: ScanSummary): Promise<void> {
  // Yarıda kesilen bir tarama, daha önce tamamlanmış sonucun üzerine yazmasın.
  if (summary.cancelled && (await getScanSummary(friendId))?.cancelled === false) return;
  const db = await getDb();
  await db.runAsync('INSERT OR REPLACE INTO scan_summaries (friendId, summary) VALUES (?, ?)', [
    friendId,
    JSON.stringify(summary),
  ]);
}

async function deleteScanSummary(friendId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM scan_summaries WHERE friendId = ?', [friendId]);
}

// --- scanned_photos: galeri taraması önbelleği (artımlı tarama için) ---

export interface CachedScanResult {
  faceCount: number;
  embeddings: number[][];
}

export async function getCachedScan(assetId: string): Promise<CachedScanResult | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ faceCount: number; embeddings: string }>(
    'SELECT faceCount, embeddings FROM scanned_photos WHERE assetId = ?',
    [assetId]
  );
  if (!row) return null;
  return { faceCount: row.faceCount, embeddings: JSON.parse(row.embeddings) as number[][] };
}

export async function setCachedScan(assetId: string, result: CachedScanResult): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT OR REPLACE INTO scanned_photos (assetId, faceCount, embeddings, scannedAt) VALUES (?, ?, ?, ?)',
    [assetId, result.faceCount, JSON.stringify(result.embeddings), Date.now()]
  );
}

/** Test/debug amaçlı: tarama önbelleğini tamamen temizler. */
export async function clearScanCache(): Promise<void> {
  const db = await getDb();
  await db.execAsync('DELETE FROM scanned_photos; DELETE FROM scan_summaries;');
}

/**
 * Android'de tarama bir foreground service içinde sürüyor; kullanıcı bu ekrandan
 * çıkıp girerse (ya da başka bir arkadaşın tarama ekranını açarsa) component
 * unmount/remount olabilir. Tarama durumunu bu yüzden component state'i değil,
 * friendId'ye göre modül seviyesinde bir store'da tutuyoruz — arka plandaki
 * döngü hep aynı store'u güncelliyor, ekran her mount olduğunda kaldığı yerden okuyor.
 */

export interface MatchItem {
  assetId: string;
  uri: string;
  thumbnailUri: string;
  similarity: number;
  source: 'device' | 'google-photos';
  /** Sadece Google Photos eşleşmelerinde: asıl dosyayı indirebilmek için. */
  remote?: { baseUrl: string; mimeType: string };
}

/** "Neden eşleşme yok?" sorusunu yanıtlamak için tarama sırasında toplanan sayılar. */
export interface ScanStats {
  /** İçinde en az bir yüz bulunan fotoğraf sayısı. */
  withFace: number;
  /** Hata verip atlanan fotoğraf sayısı ve ilk hatanın metni. */
  failed: number;
  firstError: string | null;
  /** Eşiğin altında kalanlar dahil görülen en yüksek benzerlik. */
  best: number;
  threshold: number;
}

export type ScanState =
  | { phase: 'idle' }
  | { phase: 'scanning'; processed: number; total: number; stats?: ScanStats }
  | { phase: 'done'; processed: number; total: number; cancelled: boolean; stats?: ScanStats };

export type GooglePhotosState =
  | { phase: 'idle' }
  | { phase: 'connecting' }
  | { phase: 'waiting-for-selection' }
  | { phase: 'matching'; processed: number; total: number }
  | { phase: 'done' };

export interface ScanEntry {
  scanState: ScanState;
  matches: MatchItem[];
  error: string | null;
  googlePhotosState: GooglePhotosState;
}

const DEFAULT_ENTRY: ScanEntry = {
  scanState: { phase: 'idle' },
  matches: [],
  error: null,
  googlePhotosState: { phase: 'idle' },
};

const stores = new Map<string, ScanEntry>();
const listeners = new Map<string, Set<(entry: ScanEntry) => void>>();

export function getScanEntry(friendId: string): ScanEntry {
  return stores.get(friendId) ?? DEFAULT_ENTRY;
}

export function updateScanEntry(friendId: string, partial: Partial<ScanEntry>): void {
  const next = { ...getScanEntry(friendId), ...partial };
  stores.set(friendId, next);
  listeners.get(friendId)?.forEach((listener) => listener(next));
}

export function subscribeScanEntry(friendId: string, listener: (entry: ScanEntry) => void): () => void {
  if (!listeners.has(friendId)) {
    listeners.set(friendId, new Set());
  }
  listeners.get(friendId)!.add(listener);
  return () => listeners.get(friendId)?.delete(listener);
}

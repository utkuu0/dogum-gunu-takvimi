import { PermissionsAndroid, Platform } from 'react-native';
import { File } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { getCachedScan, setCachedScan } from './db';
import { bestSimilarity, createThumbnail, getAllFaceEmbeddings } from './faceMatch';
import { downloadPickedItem, type PickedMediaItem } from './googlePhotosPicker';
import type { MatchItem } from './scanStore';

/** Fotoğraftaki yüzlerin embedding'leri; daha önce taranmışsa önbellekten gelir. */
export async function getPhotoEmbeddings(assetId: string): Promise<number[][]> {
  const cached = await getCachedScan(assetId);
  if (cached) return cached.embeddings;

  const uri = await new MediaLibrary.Asset(assetId).getUri();
  const embeddings = await getAllFaceEmbeddings(uri);
  await setCachedScan(assetId, { faceCount: embeddings.length, embeddings });
  return embeddings;
}

/** Eşleşen bir galeri fotoğrafını sonuç listesinde gösterilecek hale getirir. */
export async function createMatch(assetId: string, similarity: number): Promise<MatchItem> {
  const uri = await new MediaLibrary.Asset(assetId).getUri();
  let thumbnailUri = uri;
  try {
    thumbnailUri = await createThumbnail(uri);
  } catch {
    // Thumbnail üretilemezse orijinal görseli kullan (yavaş ama çalışır).
  }
  return { assetId, uri, thumbnailUri, similarity, source: 'device' };
}

/**
 * Kullanıcının Google Photos picker'da seçtiği (küçük, ad-hoc) fotoğraf grubunu
 * indirip yüz eşleştirmeden geçirir. Cihaz galerisi taramasının aksine burada
 * artımlı önbellek yok — seçim her seferinde yeni ve küçük olduğu için gerekmiyor.
 */
export async function matchGooglePhotosItems(
  items: PickedMediaItem[],
  references: number[][],
  threshold: number,
  getAccessToken: () => Promise<string>,
  onProgress: (processed: number, total: number) => void
): Promise<{ matches: MatchItem[]; failed: number }> {
  const found: MatchItem[] = [];
  let failed = 0;
  let accessToken = await getAccessToken();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    try {
      let localUri: string;
      try {
        localUri = await downloadPickedItem(item, accessToken);
      } catch {
        // Uzun taramada token'ın süresi dolabilir: yenileyip bir kez daha dene.
        accessToken = await getAccessToken();
        localUri = await downloadPickedItem(item, accessToken);
      }
      const embeddings = await getAllFaceEmbeddings(localUri);

      const similarity = bestSimilarity(references, embeddings);

      if (similarity >= threshold) {
        let thumbnailUri = localUri;
        try {
          thumbnailUri = await createThumbnail(localUri);
        } catch {
          // Thumbnail üretilemezse indirilen görseli kullan.
        }
        found.push({
          assetId: `gphotos-${item.id}`,
          uri: localUri,
          thumbnailUri,
          similarity,
          source: 'google-photos',
          remote: { baseUrl: item.baseUrl, mimeType: item.mimeType },
        });
      } else {
        // Eşleşmeyen kopyalar yüzlerce fotoğrafta önbelleği şişirmesin.
        new File(localUri).delete();
      }
    } catch {
      failed += 1;
      // Tek bir fotoğrafın indirilememesi/işlenememesi taramanın tamamını durdurmasın.
    }

    onProgress(i + 1, items.length);
  }

  return { matches: found, failed };
}

export async function requestAndroidNotificationPermission(): Promise<void> {
  if (Platform.OS !== 'android' || Platform.Version < 33) return;
  try {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  } catch {
    // İzin reddedilse de foreground service çalışmaya devam eder, sadece bildirim görünmez.
  }
}

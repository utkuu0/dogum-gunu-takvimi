import {
  getFaceReferences,
  hasLegacyProfile,
  setProfileReference,
  type FaceReference,
} from './db';
import { tryGetReferenceFace } from './faceMatch';

/**
 * Arkadaşın referans yüzlerini döndürür. Eski sürümde kaydedilmiş bir profil varsa,
 * yeni hizalama ile profil fotoğrafından yeniden üretir.
 */
export async function loadFaceReferences(
  friendId: string,
  photoUrl: string | null | undefined
): Promise<FaceReference[]> {
  const references = await getFaceReferences(friendId);
  if (references.length > 0 || !photoUrl || !(await hasLegacyProfile(friendId))) {
    return references;
  }

  try {
    const face = await tryGetReferenceFace(photoUrl);
    if (!face) return references;
    await setProfileReference(friendId, face);
  } catch {
    // Fotoğraf dosyası silinmiş olabilir; kullanıcı ekrandan yeni fotoğraf ekleyebilir.
    return references;
  }
  return getFaceReferences(friendId);
}

import { apiClient } from '../api/client';
import { requestServerAuthCode } from '../auth/googleSignIn';

const PICKER_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';

export class GooglePhotosAuthCancelledError extends Error {
  constructor() {
    super('Google Photos yetkilendirmesi iptal edildi.');
    this.name = 'GooglePhotosAuthCancelledError';
  }
}

/**
 * Google'ın native giriş penceresiyle Photos izni alır ve tek kullanımlık yetki kodunu
 * sunucuya yollar; token değişimi sunucuda Web client'ının gizli anahtarıyla yapılır.
 */
export async function connectGooglePhotos(): Promise<void> {
  const serverAuthCode = await requestServerAuthCode([PICKER_SCOPE]);
  if (!serverAuthCode) {
    throw new GooglePhotosAuthCancelledError();
  }
  await apiClient.post('/photos/authorize', { serverAuthCode });
}

export async function isGooglePhotosConnected(): Promise<boolean> {
  const { data } = await apiClient.get<{ authorized: boolean }>('/photos/authorized');
  return data.authorized;
}

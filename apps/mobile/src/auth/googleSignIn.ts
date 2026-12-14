import { GoogleSignin } from '@react-native-google-signin/google-signin';

let configured = false;

function ensureConfigured() {
  if (configured) return;
  GoogleSignin.configure({
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  });
  configured = true;
}

export class GoogleSignInCancelledError extends Error {
  constructor() {
    super('Google ile giriş iptal edildi.');
    this.name = 'GoogleSignInCancelledError';
  }
}

/** Google Sign-In akışını başlatır, başarılı olursa backend'e gönderilecek idToken'ı döner. */
export async function signInWithGoogle(): Promise<string> {
  ensureConfigured();

  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  const response = await GoogleSignin.signIn();

  if (response.type === 'cancelled') {
    throw new GoogleSignInCancelledError();
  }

  const idToken = response.data.idToken;
  if (!idToken) {
    throw new Error('Google idToken alınamadı.');
  }
  return idToken;
}

/**
 * Verilen izinlerle yeniden Google girişi açıp sunucunun token'a çevireceği yetki kodunu döner.
 * Kullanıcı vazgeçerse null döner. Uygulamanın kendi oturumunu (JWT) etkilemez.
 */
export async function requestServerAuthCode(scopes: string[]): Promise<string | null> {
  GoogleSignin.configure({
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    scopes,
    offlineAccess: true,
    // Android'de refresh token'ın her seferinde gelmesi için gerekli.
    forceCodeForRefreshToken: true,
  });
  // Bir sonraki normal girişte varsayılan ayara dönülsün.
  configured = false;

  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  // Önbellekteki (kullanılmış olabilecek) kod yerine taze kod almak için.
  await signOutGoogle();
  const response = await GoogleSignin.signIn();

  if (response.type === 'cancelled') {
    return null;
  }
  if (!response.data.serverAuthCode) {
    throw new Error('Google yetki kodu alınamadı.');
  }
  return response.data.serverAuthCode;
}

export async function signOutGoogle(): Promise<void> {
  try {
    await GoogleSignin.signOut();
  } catch {
    // Zaten çıkış yapılmışsa sessizce geç.
  }
}

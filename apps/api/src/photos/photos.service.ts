import { BadGatewayException, BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type Credentials, OAuth2Client } from 'google-auth-library';
import { PrismaService } from '../prisma/prisma.service';
import { AuthorizePhotosDto } from './dto/authorize-photos.dto';

const PICKER_API_BASE = 'https://photospicker.googleapis.com/v1';
const PICKER_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';

export interface PickerSession {
  id: string;
  pickerUri: string;
  mediaItemsSet: boolean;
  pollingConfig?: { pollInterval?: string; timeoutIn?: string };
}

export interface PickedMediaItem {
  id: string;
  createTime: string;
  baseUrl: string;
  mimeType: string;
}

@Injectable()
export class PhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService
  ) {}

  /** Mobildeki serverAuthCode Web client'ı için üretilir; değişim de onunla yapılır. */
  private createOAuthClient(): OAuth2Client {
    return new OAuth2Client({
      clientId: this.configService.getOrThrow<string>('GOOGLE_WEB_CLIENT_ID'),
      clientSecret: this.configService.getOrThrow<string>('GOOGLE_WEB_CLIENT_SECRET'),
    });
  }

  async authorize(userId: string, dto: AuthorizePhotosDto): Promise<void> {
    const { tokens } = await exchangeAuthorizationCode(this.createOAuthClient(), dto.serverAuthCode);

    if (!tokens.access_token || !tokens.expiry_date) {
      throw new BadRequestException('Google beklenen token bilgilerini döndürmedi.');
    }
    if (!tokens.scope?.split(' ').includes(PICKER_SCOPE)) {
      throw new BadRequestException('Google Photos izni verilmedi. Tekrar deneyip izni onayla.');
    }

    const existing = await this.prisma.googlePhotosAuthorization.findUnique({ where: { userId } });
    const refreshToken = tokens.refresh_token ?? existing?.refreshToken;
    if (!refreshToken) {
      throw new BadRequestException('Google kalıcı erişim anahtarı döndürmedi, tekrar dene.');
    }

    const data = {
      accessToken: tokens.access_token,
      refreshToken,
      expiryDate: new Date(tokens.expiry_date),
    };
    await this.prisma.googlePhotosAuthorization.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
  }

  async isAuthorized(userId: string): Promise<boolean> {
    const record = await this.prisma.googlePhotosAuthorization.findUnique({ where: { userId } });
    return record !== null;
  }

  private async getValidAccessToken(userId: string): Promise<string> {
    const record = await this.prisma.googlePhotosAuthorization.findUnique({ where: { userId } });
    if (!record) {
      throw new BadRequestException(
        'Google Photos bağlı değil. Önce POST /photos/authorize ile yetkilendirme yapmalısın.'
      );
    }

    const ONE_MINUTE_MS = 60_000;
    if (record.expiryDate.getTime() > Date.now() + ONE_MINUTE_MS) {
      return record.accessToken;
    }

    const client = this.createOAuthClient();
    client.setCredentials({ refresh_token: record.refreshToken });

    let credentials: Credentials;
    try {
      ({ credentials } = await client.refreshAccessToken());
    } catch (err) {
      if (!isInvalidGrant(err)) {
        throw new BadGatewayException('Google Photos token yenilenemedi, biraz sonra tekrar dene.');
      }
      // İzin iptal edilmiş ya da süresi dolmuş (test modunda 7 gün): kaydı sil ki yeniden bağlanılsın.
      await this.prisma.googlePhotosAuthorization.delete({ where: { userId } });
      throw new BadRequestException(
        'Google Photos bağlantısının süresi dolmuş. Butona tekrar basıp yeniden bağlan.'
      );
    }

    if (!credentials.access_token || !credentials.expiry_date) {
      throw new BadGatewayException('Google token yenileme beklenen bilgileri döndürmedi.');
    }

    await this.prisma.googlePhotosAuthorization.update({
      where: { userId },
      data: {
        accessToken: credentials.access_token,
        expiryDate: new Date(credentials.expiry_date),
      },
    });

    return credentials.access_token;
  }

  /**
   * Not: Bu metotlar Google Photos Picker API'nin dokümante edilmiş REST şemasına göre
   * yazıldı ama gerçek Google kimlik bilgileriyle canlı test edilemedi — Picker API
   * göreceli yeni ve şema küçük detaylarda değişmiş olabilir, GCP kurulumu yapılıp ilk
   * denemede hata alınırsa Google'ın güncel dokümantasyonuyla karşılaştırılması gerekir.
   */
  async createSession(userId: string): Promise<PickerSession> {
    const accessToken = await this.getValidAccessToken(userId);

    const response = await fetch(`${PICKER_API_BASE}/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    if (!response.ok) {
      throw new BadGatewayException(`Google Photos session oluşturulamadı (${response.status}).`);
    }

    return response.json() as Promise<PickerSession>;
  }

  async getSession(userId: string, sessionId: string): Promise<PickerSession> {
    const accessToken = await this.getValidAccessToken(userId);

    const response = await fetch(`${PICKER_API_BASE}/sessions/${sessionId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!response.ok) {
      throw new BadGatewayException(`Google Photos session durumu alınamadı (${response.status}).`);
    }

    return response.json() as Promise<PickerSession>;
  }

  async listPickedItems(userId: string, sessionId: string): Promise<PickedMediaItem[]> {
    const accessToken = await this.getValidAccessToken(userId);
    const items: PickedMediaItem[] = [];
    let pageToken: string | undefined;

    // Google sayfa başına en fazla 100 öğe döner; seçilenlerin hepsi alınana kadar devam et.
    do {
      const query = new URLSearchParams({ sessionId, pageSize: '100' });
      if (pageToken) query.set('pageToken', pageToken);

      const response = await fetch(`${PICKER_API_BASE}/mediaItems?${query.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (!response.ok) {
        throw new BadGatewayException(`Seçilen fotoğraflar alınamadı (${response.status}).`);
      }

      const body = (await response.json()) as {
        mediaItems?: Array<{
          id: string;
          createTime: string;
          mediaFile: { baseUrl: string; mimeType: string };
        }>;
        nextPageToken?: string;
      };

      for (const item of body.mediaItems ?? []) {
        items.push({
          id: item.id,
          createTime: item.createTime,
          baseUrl: item.mediaFile.baseUrl,
          mimeType: item.mediaFile.mimeType,
        });
      }
      pageToken = body.nextPageToken;
    } while (pageToken);

    return items;
  }

  /** Mobil, baseUrl'den görsel indirirken bu access token'ı Authorization header'ında kullanmalı. */
  async getAccessTokenForDownload(userId: string): Promise<string> {
    return this.getValidAccessToken(userId);
  }
}

async function exchangeAuthorizationCode(client: OAuth2Client, code: string) {
  try {
    return await client.getToken(code);
  } catch {
    throw new BadRequestException('Google Photos yetkilendirme kodu doğrulanamadı.');
  }
}

function isInvalidGrant(err: unknown): boolean {
  const data = (err as { response?: { data?: { error?: string } } }).response?.data;
  return data?.error === 'invalid_grant';
}

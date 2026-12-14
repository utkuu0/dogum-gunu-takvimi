import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { PhotosService } from './photos.service';

jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('PhotosService.listPickedItems', () => {
  afterEach(() => jest.restoreAllMocks());

  it('tüm sayfaları toplar', async () => {
    const prisma = {
      googlePhotosAuthorization: {
        findUnique: jest.fn().mockResolvedValue({
          accessToken: 'token',
          expiryDate: new Date(Date.now() + 3_600_000),
        }),
      },
    };
    const page = (id: string, nextPageToken?: string) =>
      new Response(
        JSON.stringify({
          mediaItems: [{ id, createTime: '', mediaFile: { baseUrl: id, mimeType: 'image/jpeg' } }],
          nextPageToken,
        })
      );
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(page('a', 'p2'))
      .mockResolvedValueOnce(page('b'));

    const service = new PhotosService(prisma as unknown as PrismaService, {} as ConfigService);
    const items = await service.listPickedItems('user', 'session');

    expect(items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain('pageToken=p2');
  });
});

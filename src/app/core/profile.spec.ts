import { TestBed } from '@angular/core/testing';

import { Api, ApiError } from './api';
import { FIRESTORE_LOADER } from './firebase';
import { UNREACHABLE } from './messages';
import { PhotoResizer } from './photo-resize';
import { MyProfile } from './profile';

describe('MyProfile (NKB-301)', () => {
  const api = { post: vi.fn() };
  const fetchMock = vi.fn();
  const original = new File(['a much larger photo'], 'me.png', { type: 'image/png' });
  const photo = new File(['photo'], 'me.jpg', { type: 'image/jpeg' });
  const resizer = { resize: vi.fn() };

  beforeEach(() => {
    api.post
      .mockReset()
      .mockImplementation(async (path: string) =>
        path === '/v1/photos/upload-url'
          ? { url: 'https://worker.test/photos/ama/1.png?sig=x', path: 'photos/ama/1.png' }
          : {},
      );
    resizer.resize.mockReset().mockResolvedValue(photo);
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    TestBed.configureTestingModule({
      providers: [
        { provide: Api, useValue: api },
        { provide: FIRESTORE_LOADER, useValue: vi.fn() },
        { provide: PhotoResizer, useValue: resizer },
      ],
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('resizes the photo, asks the Worker for a link of its type and size, uploads to it, and gives the path', async () => {
    const path = await TestBed.inject(MyProfile).uploadPhoto(original);

    expect(resizer.resize).toHaveBeenCalledWith(original);
    expect(api.post).toHaveBeenCalledWith('/v1/photos/upload-url', {
      contentType: 'image/jpeg',
      size: photo.size,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://worker.test/photos/ama/1.png?sig=x',
      expect.objectContaining({
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: photo,
      }),
    );
    expect(path).toBe('photos/ama/1.png');
  });

  it('passes on why the Worker refused the upload', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: 'Photo link has expired' }, { status: 403 }),
    );

    await expect(TestBed.inject(MyProfile).uploadPhoto(original)).rejects.toEqual(
      new ApiError(403, 'Photo link has expired'),
    );
  });

  it('says Nkabom could not be reached when the upload fails to connect', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(TestBed.inject(MyProfile).uploadPhoto(original)).rejects.toEqual(
      new ApiError(0, UNREACHABLE),
    );
  });

  it('sends the registration to the Worker', async () => {
    const details = {
      firstNames: 'Ama',
      surname: 'Mensah',
      dateOfBirth: '1998-03-01',
      stage: 'student' as const,
      courseOrOccupation: 'Nursing',
      graduationYear: 2027,
      photoPath: 'photos/ama/1.png',
      privacyConsent: true as const,
      constitutionVersionId: 'v1',
    };
    await TestBed.inject(MyProfile).register(details);

    expect(api.post).toHaveBeenCalledWith('/v1/registration', details);
  });
});

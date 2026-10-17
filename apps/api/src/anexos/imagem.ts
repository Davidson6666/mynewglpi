// Image metadata removal (docs/etapa-4.md, criterion 6). The image is decoded and encoded
// again with sharp, which drops EXIF (GPS, capture date, device model), XMP, IPTC and
// embedded thumbnails unless asked to keep them. The EXIF orientation is applied to the
// pixels first, so photos keep their correct rotation after the metadata is gone.
import sharp from 'sharp';

/** Decoding limit: ~50 megapixels (a 10 MB file can decompress into a huge bitmap). */
const MAX_PIXELS = 50_000_000;

export type TipoImagem = 'image/jpeg' | 'image/png' | 'image/webp';

/** Throws when the content cannot be decoded as the given type. */
export async function limparImagem(entrada: Buffer, tipo: TipoImagem): Promise<Buffer> {
  const img = sharp(entrada, {
    failOn: 'error',
    limitInputPixels: MAX_PIXELS,
    // Only the first frame of animated images: attachments are screenshots and photos.
    animated: false,
  }).autoOrient();
  switch (tipo) {
    case 'image/jpeg':
      return img.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
    case 'image/png':
      return img.png({ compressionLevel: 9 }).toBuffer();
    case 'image/webp':
      return img.webp({ quality: 90 }).toBuffer();
  }
}

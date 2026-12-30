import { PDFiumLibrary } from '@hyzyla/pdfium';
import sharp from 'sharp';

export async function renderPdfPageToPng(pdf: Buffer, pageIndex = 0, scale = 4): Promise<Buffer> {
  const library = await PDFiumLibrary.init();
  const document = await library.loadDocument(pdf);
  try {
    const page = document.getPage(pageIndex);
    try {
      const image = await page.render({
        scale,
        render: async (options) =>
          sharp(options.data, {
            raw: { width: options.width, height: options.height, channels: 4 },
          })
            .png()
            .toBuffer(),
      });
      return Buffer.from(image.data);
    } finally {
      page.close();
    }
  } finally {
    document.destroy();
    library.destroy();
  }
}

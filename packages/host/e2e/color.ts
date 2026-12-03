import type { Page } from '@playwright/test';

/** An sRGB color, each channel 0 to 255. */
export type Rgb = { r: number; g: number; b: number };

/** The WCAG relative luminance of a color. */
export function luminance({ r, g, b }: Rgb): number {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((value) => {
    const c = value / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** The WCAG contrast ratio of two colors, 1 or more. */
export function contrast(one: Rgb, other: Rgb): number {
  const lines = [luminance(one), luminance(other)];
  return (Math.max(...lines) + 0.05) / (Math.min(...lines) + 0.05);
}

/**
 * The color Chromium paints at a point of the viewport, with every filter,
 * wash, and layer applied: a one-pixel screenshot, read back through a canvas.
 * A computed style gives the color before an ancestor's filter.
 */
export async function paintedAt(page: Page, x: number, y: number): Promise<Rgb> {
  const shot = await page.screenshot({ clip: { height: 1, width: 1, x, y } });
  return page.evaluate(
    async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext('2d');
      if (context === null) {
        throw new Error('no 2d canvas context');
      }
      context.drawImage(image, 0, 0);
      const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
      return { b, g, r };
    },
    `data:image/png;base64,${shot.toString('base64')}`,
  );
}

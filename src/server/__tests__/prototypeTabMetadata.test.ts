import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPrototypeFaviconLink, getPrototypeTabTitle } from '../prototypeTabMetadata.ts';

describe('prototypeTabMetadata', () => {
  it('returns valid prototype favicon link using prototype-favicon.png', () => {
    const link = getPrototypeFaviconLink();
    expect(link).toMatch(/^<link rel="icon" type="image\/png" href="data:image\/png;base64,([A-Za-z0-9+/=]+)">$/u);

    const match = link.match(/data:image\/png;base64,([^"]+)/u);
    expect(match).not.toBeNull();
    const base64Str = match![1];

    const expectedBuffer = fs.readFileSync(new URL('../../../assets/images/prototype-favicon.png', import.meta.url));
    expect(Buffer.from(base64Str, 'base64')).toEqual(expectedBuffer);

    // PNG signature check
    expect(expectedBuffer.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    // Dimensions: 48x48
    const width = expectedBuffer.readUInt32BE(16);
    const height = expectedBuffer.readUInt32BE(20);
    expect(width).toBe(48);
    expect(height).toBe(48);
  });

  it('generates prototype tab title with fallback and suffix', () => {
    // When no project metadata exists, falls back to displayName or entryName
    const title = getPrototypeTabTitle(process.cwd(), 'sample-page', '协同办公');
    expect(title).toBe('协同办公原型');
  });
});

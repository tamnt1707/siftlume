// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from '@/lib/extractors';

// Save to Obsidian writes the author and publication date the page states.
describe('htmlToMarkdown article metadata', () => {
  const body =
    '<article><h1>Batteries</h1>' +
    '<p>Battery prices fell again this year, and sales grew.</p>'.repeat(20) +
    '</article>';

  it('reads the author and date from meta tags and JSON-LD', () => {
    const html = `<html><head><title>Batteries</title>
      <meta name="author" content="Jane Doe">
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"NewsArticle","headline":"Batteries","datePublished":"2026-11-20T08:00:00Z","author":{"@type":"Person","name":"Jane Doe"}}</script>
      </head><body>${body}</body></html>`;
    const res = htmlToMarkdown(html, 'https://example.com/a');
    expect(res.author).toBe('Jane Doe');
    expect(res.published).toBe('2026-11-20T08:00:00Z');
  });

  it('leaves them out when the page does not say', () => {
    const res = htmlToMarkdown(
      `<html><head><title>x</title></head><body>${body}</body></html>`,
      'https://example.com/a',
    );
    expect(res.author).toBeUndefined();
    expect(res.published).toBeUndefined();
  });
});

import { sanitizePostBody } from '../src/blog/sanitize.js';

test.each([
  ['<script>alert(1)</script><p>hi</p>', '<p>hi</p>'],
  ['<img src=x onerror=alert(1)>', '<img src="x">'],
  ['<a href="javascript:alert(1)">x</a>', '<a>x</a>'],
  ['<svg onload=alert(1)>', ''],
  ['<b>굵게</b> <a href="https://example.com">링크</a>', '<b>굵게</b> <a href="https://example.com">링크</a>'],
  ['<a href="data:text/html,x">x</a>', '<a>x</a>'],
  ['<a href="vbscript:x">x</a>', '<a>x</a>'],
  ['<a href="/posts/1">x</a>', '<a href="/posts/1">x</a>'],
  ['<img src="data:image/png;base64,AAAA">', '<img>'],
  ['<p style="color:red" class="a">x</p>', '<p>x</p>'],
])('sanitizePostBody(%s)', (input, expected) => expect(sanitizePostBody(input)).toBe(expected));

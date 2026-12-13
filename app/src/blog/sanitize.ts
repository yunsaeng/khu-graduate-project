import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

// 창은 한 번만 만듭니다. 요청마다 만들면 느립니다
const purify = createDOMPurify(new JSDOM('').window as unknown as Window & typeof globalThis);

// DOMPurify 기본 정규식에서 허용 스킴을 http/https로만 줄인 것입니다 (스킴이 없는 상대 URL은 허용)
const ALLOWED_URI = /^(?:https?:|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

// DOMPurify는 img src의 data: URI를 따로 허용하므로, 스킴 규칙대로 지웁니다
purify.addHook('afterSanitizeAttributes', (node) => {
  for (const name of ['src', 'href']) {
    if (/^\s*data:/i.test(node.getAttribute(name) ?? '')) node.removeAttribute(name);
  }
});

/** 글 본문을 출력 직전에 정화합니다. 저장된 원문은 바꾸지 않습니다. */
export function sanitizePostBody(html: string): string {
  return purify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'br', 'b', 'strong', 'i', 'em', 'a', 'img', 'ul', 'ol', 'li', 'blockquote'],
    ALLOWED_ATTR: ['href', 'src', 'alt'],
    ALLOWED_URI_REGEXP: ALLOWED_URI,
  });
}

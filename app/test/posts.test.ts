import { createUser } from '../src/users/users.repo.js';
import { createPost, deletePost, getPost, listPosts, searchPosts } from '../src/blog/posts.repo.js';
import { addComment, listComments } from '../src/blog/comments.repo.js';
import { testDeps } from './setup.js';

async function twoUsers() {
  const { pool } = await testDeps();
  const a = await createUser(pool, { username: 'alice', password: 'password-1234' });
  const b = await createUser(pool, { username: 'bobby', password: 'password-1234' });
  return { pool, a: a.id, b: b.id };
}

test('글을 만들고 최신순으로 나열하고 조회한다', async () => {
  const { pool, a } = await twoUsers();
  const first = await createPost(pool, { authorId: a, title: '첫 글', bodyHtml: '<p>1</p>' });
  const second = await createPost(pool, { authorId: a, title: '둘째 글', bodyHtml: '<p>2</p>' });
  expect((await listPosts(pool)).map((p) => p.id)).toEqual([second, first]);
  const post = await getPost(pool, first);
  expect(post).toMatchObject({ id: first, authorId: a, authorName: 'alice', title: '첫 글', bodyHtml: '<p>1</p>' });
  expect(await getPost(pool, 999999)).toBeNull();
});

test('남의 글은 forbidden, 없는 글은 not_found', async () => {
  const { pool, a, b } = await twoUsers();
  const id = await createPost(pool, { authorId: a, title: 't', bodyHtml: 'b' });
  expect(await deletePost(pool, id, b)).toBe('forbidden');
  expect(await getPost(pool, id)).not.toBeNull();
  expect(await deletePost(pool, 999999, a)).toBe('not_found');
  expect(await deletePost(pool, id, a)).toBe('deleted');
  expect(await getPost(pool, id)).toBeNull();
});

test('검색어의 % _ 는 문자로 취급한다', async () => {
  const { pool, a } = await twoUsers();
  await createPost(pool, { authorId: a, title: '100% 확실', bodyHtml: 'x' });
  await createPost(pool, { authorId: a, title: '1000 확실', bodyHtml: 'x' });
  await createPost(pool, { authorId: a, title: 'snake_case', bodyHtml: 'x' });
  await createPost(pool, { authorId: a, title: 'snakeXcase', bodyHtml: 'x' });
  await createPost(pool, { authorId: a, title: 'back\\slash', bodyHtml: 'x' });
  expect((await searchPosts(pool, '100%')).map((p) => p.title)).toEqual(['100% 확실']);
  expect((await searchPosts(pool, 'snake_case')).map((p) => p.title)).toEqual(['snake_case']);
  expect((await searchPosts(pool, '%')).map((p) => p.title)).toEqual(['100% 확실']);
  expect((await searchPosts(pool, '\\')).map((p) => p.title)).toEqual(['back\\slash']);
});

test('제목과 본문 모두에서 검색한다', async () => {
  const { pool, a } = await twoUsers();
  await createPost(pool, { authorId: a, title: '제목', bodyHtml: '<p>needle</p>' });
  expect(await searchPosts(pool, 'needle')).toHaveLength(1);
});

test('1,000자 검색어도 오류 없이 결과를 돌려준다', async () => {
  const { pool } = await twoUsers();
  expect(await searchPosts(pool, 'a'.repeat(1000))).toEqual([]);
});

test('글을 지우면 댓글도 지워진다', async () => {
  const { pool, a, b } = await twoUsers();
  const id = await createPost(pool, { authorId: a, title: 't', bodyHtml: 'b' });
  await addComment(pool, { postId: id, authorId: b, body: '첫 댓글' });
  await addComment(pool, { postId: id, authorId: a, body: '둘째 댓글' });
  expect((await listComments(pool, id)).map((c) => [c.authorName, c.body])).toEqual([['bobby', '첫 댓글'], ['alice', '둘째 댓글']]);
  await deletePost(pool, id, a);
  expect(await listComments(pool, id)).toEqual([]);
  const [rows] = await pool.query<any[]>('SELECT COUNT(*) AS n FROM comments');
  expect(rows[0].n).toBe(0);
});

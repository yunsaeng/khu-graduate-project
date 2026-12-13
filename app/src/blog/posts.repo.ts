import type mysql from 'mysql2/promise';

export interface Post {
  id: number;
  authorId: number;
  authorName: string;
  title: string;
  bodyHtml: string;
  createdAt: Date;
}

export const MAX_SEARCH_LENGTH = 200;

const SELECT_POST = `SELECT p.id, p.author_id, u.username, p.title, p.body_html, p.created_at
  FROM posts p JOIN users u ON u.id = p.author_id`;

const toPost = (r: mysql.RowDataPacket): Post => ({
  id: r.id,
  authorId: r.author_id,
  authorName: r.username,
  title: r.title,
  bodyHtml: r.body_html,
  createdAt: r.created_at,
});

export async function createPost(
  pool: mysql.Pool,
  input: { authorId: number; title: string; bodyHtml: string },
): Promise<number> {
  const [result] = await pool.execute<mysql.ResultSetHeader>(
    'INSERT INTO posts (author_id, title, body_html) VALUES (?, ?, ?)',
    [input.authorId, input.title, input.bodyHtml],
  );
  return result.insertId;
}

export async function listPosts(pool: mysql.Pool): Promise<Post[]> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(`${SELECT_POST} ORDER BY p.id DESC`);
  return rows.map(toPost);
}

export async function getPost(pool: mysql.Pool, id: number): Promise<Post | null> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(`${SELECT_POST} WHERE p.id = ?`, [id]);
  return rows[0] ? toPost(rows[0]) : null;
}

export async function deletePost(
  pool: mysql.Pool,
  id: number,
  authorId: number,
): Promise<'deleted' | 'not_found' | 'forbidden'> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>('SELECT author_id FROM posts WHERE id = ?', [id]);
  if (!rows[0]) return 'not_found';
  if (rows[0].author_id !== authorId) return 'forbidden';
  await pool.execute('DELETE FROM posts WHERE id = ? AND author_id = ?', [id, authorId]);
  return 'deleted';
}

/** 제목과 본문을 LIKE로 찾습니다. 검색어의 % _ \ 는 문자 그대로 비교합니다. */
export async function searchPosts(pool: mysql.Pool, q: string): Promise<Post[]> {
  const escaped = q.slice(0, MAX_SEARCH_LENGTH).replace(/[\\%_]/g, '\\$&');
  const pattern = `%${escaped}%`;
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    `${SELECT_POST} WHERE p.title LIKE ? OR p.body_html LIKE ? ORDER BY p.id DESC`,
    [pattern, pattern],
  );
  return rows.map(toPost);
}

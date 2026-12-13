import type mysql from 'mysql2/promise';

export interface Comment {
  id: number;
  postId: number;
  authorName: string;
  body: string;
  createdAt: Date;
}

export async function addComment(
  pool: mysql.Pool,
  input: { postId: number; authorId: number; body: string },
): Promise<number> {
  const [result] = await pool.execute<mysql.ResultSetHeader>(
    'INSERT INTO comments (post_id, author_id, body) VALUES (?, ?, ?)',
    [input.postId, input.authorId, input.body],
  );
  return result.insertId;
}

export async function listComments(pool: mysql.Pool, postId: number): Promise<Comment[]> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    `SELECT c.id, c.post_id, u.username, c.body, c.created_at
     FROM comments c JOIN users u ON u.id = c.author_id
     WHERE c.post_id = ? ORDER BY c.id ASC`,
    [postId],
  );
  return rows.map((r) => ({
    id: r.id,
    postId: r.post_id,
    authorName: r.username,
    body: r.body,
    createdAt: r.created_at,
  }));
}

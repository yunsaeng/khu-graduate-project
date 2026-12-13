import bcrypt from 'bcrypt';
import type mysql from 'mysql2/promise';

const BCRYPT_COST = 10;

export interface User {
  id: number;
  username: string;
}

export class DuplicateUsernameError extends Error {
  constructor() {
    super('이미 사용 중인 아이디입니다');
    this.name = 'DuplicateUsernameError';
  }
}

export class ValidationError extends Error {
  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'ValidationError';
  }
}

function validateUsername(username: string): void {
  if (!/^[a-zA-Z0-9_]{3,50}$/.test(username)) {
    throw new ValidationError('username', '아이디는 영문, 숫자, _ 3~50자여야 합니다');
  }
}

function validatePassword(password: string): void {
  if (password.length < 8 || Buffer.byteLength(password) > 72) {
    throw new ValidationError('password', '비밀번호는 8~72자여야 합니다');
  }
}

export async function createUser(
  pool: mysql.Pool,
  input: { username: string; password: string },
): Promise<User> {
  validateUsername(input.username);
  validatePassword(input.password);
  const hash = await bcrypt.hash(input.password, BCRYPT_COST);
  try {
    const [result] = await pool.execute<mysql.ResultSetHeader>(
      'INSERT INTO users (username, password_hash) VALUES (?, ?)',
      [input.username, hash],
    );
    return { id: result.insertId, username: input.username };
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new DuplicateUsernameError();
    throw err;
  }
}

export async function verifyPassword(
  pool: mysql.Pool,
  username: string,
  password: string,
): Promise<User | null> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>(
    'SELECT id, username, password_hash FROM users WHERE username = ?',
    [username],
  );
  const row = rows[0];
  if (!row) return null;
  if (!(await bcrypt.compare(password, row.password_hash))) return null;
  return { id: row.id, username: row.username };
}

export async function changePassword(pool: mysql.Pool, userId: number, newPassword: string): Promise<void> {
  validatePassword(newPassword);
  const hash = await bcrypt.hash(newPassword, BCRYPT_COST);
  await pool.execute('UPDATE users SET password_hash = ? WHERE id = ?', [hash, userId]);
}

export async function findUserById(pool: mysql.Pool, id: number): Promise<User | null> {
  const [rows] = await pool.execute<mysql.RowDataPacket[]>('SELECT id, username FROM users WHERE id = ?', [id]);
  return rows[0] ? { id: rows[0].id, username: rows[0].username } : null;
}

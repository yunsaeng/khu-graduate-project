import bcrypt from 'bcrypt';
import { testDeps } from './setup.js';
import {
  createUser,
  verifyPassword,
  changePassword,
  findUserById,
  DuplicateUsernameError,
  ValidationError,
} from '../src/users/users.repo.js';

describe('users.repo', () => {
  test('비밀번호는 원문으로 저장되지 않는다', async () => {
    const { pool } = await testDeps();
    await createUser(pool, { username: 'alice', password: 'password123' });
    const [rows] = await pool.query<any[]>('SELECT password_hash FROM users');
    expect(rows[0].password_hash).not.toContain('password123');
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$10\$/);
  });

  test('맞는 비밀번호면 사용자를, 틀리면 null을 돌려준다', async () => {
    const { pool } = await testDeps();
    const u = await createUser(pool, { username: 'alice', password: 'password123' });
    expect(await verifyPassword(pool, 'alice', 'password123')).toEqual(u);
    expect(await verifyPassword(pool, 'alice', 'wrong-password')).toBeNull();
    expect(await verifyPassword(pool, 'nobody', 'password123')).toBeNull();
  });

  test('중복 아이디는 DuplicateUsernameError', async () => {
    const { pool } = await testDeps();
    await createUser(pool, { username: 'alice', password: 'password123' });
    await expect(createUser(pool, { username: 'alice', password: 'password456' })).rejects.toBeInstanceOf(
      DuplicateUsernameError,
    );
  });

  test('비밀번호 변경 뒤 새 비밀번호만 통과한다', async () => {
    const { pool } = await testDeps();
    const u = await createUser(pool, { username: 'alice', password: 'password123' });
    await changePassword(pool, u.id, 'newpassword456');
    expect(await verifyPassword(pool, 'alice', 'password123')).toBeNull();
    expect(await verifyPassword(pool, 'alice', 'newpassword456')).toEqual(u);
  });

  test('7자 비밀번호는 ValidationError', async () => {
    const { pool } = await testDeps();
    await expect(createUser(pool, { username: 'alice', password: '1234567' })).rejects.toBeInstanceOf(ValidationError);
    const u = await createUser(pool, { username: 'alice', password: 'password123' });
    await expect(changePassword(pool, u.id, '1234567')).rejects.toBeInstanceOf(ValidationError);
  });

  test('아이디 형식과 비밀번호 상한을 검사한다', async () => {
    const { pool } = await testDeps();
    for (const username of ['ab', 'a'.repeat(51), 'bad name', '한글이름']) {
      await expect(createUser(pool, { username, password: 'password123' })).rejects.toMatchObject({
        field: 'username',
      });
    }
    await expect(createUser(pool, { username: 'alice', password: 'a'.repeat(73) })).rejects.toMatchObject({
      field: 'password',
    });
  });

  test('findUserById', async () => {
    const { pool } = await testDeps();
    const u = await createUser(pool, { username: 'alice', password: 'password123' });
    expect(await findUserById(pool, u.id)).toEqual(u);
    expect(await findUserById(pool, 9999)).toBeNull();
  });

  test('없는 아이디여도 bcrypt.compare를 실행해 응답 시간으로 아이디 존재 여부가 드러나지 않게 한다', async () => {
    const { pool } = await testDeps();
    const spy = vi.spyOn(bcrypt, 'compare');
    try {
      expect(await verifyPassword(pool, 'nobody', 'password123')).toBeNull();
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  test('비밀번호 길이 오류 메시지는 상한을 72바이트로 알린다', async () => {
    const { pool } = await testDeps();
    await expect(createUser(pool, { username: 'alice', password: 'a'.repeat(73) })).rejects.toThrow('72바이트');
  });
});

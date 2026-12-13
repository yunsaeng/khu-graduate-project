import mysql from 'mysql2/promise';

export function createPool(url: string): mysql.Pool {
  return mysql.createPool({
    uri: url,
    multipleStatements: true,
    connectionLimit: 10,
    // 로컬 실험용 컨테이너(TLS 없음)라서 caching_sha2_password 키 조회를 허용합니다
    allowPublicKeyRetrieval: true,
  });
}

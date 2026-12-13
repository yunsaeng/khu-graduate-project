-- 이 스크립트는 MySQL 데이터 볼륨이 비어 있을 때(첫 기동)만 실행됩니다.
-- 다시 실행하려면 `docker compose down -v`로 볼륨을 지우고 다시 올립니다.
CREATE DATABASE IF NOT EXISTS lab_test;
GRANT ALL PRIVILEGES ON lab_test.* TO 'lab'@'%';
FLUSH PRIVILEGES;

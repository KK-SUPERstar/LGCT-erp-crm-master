"""启动嵌入式 PostgreSQL，用于测试。"""
import os
import sys
import time
import subprocess
import signal

def main():
    # 尝试用 testing.postgresql 启动嵌入式 PG
    try:
        from testing.postgresql import Postgresql
        pg = Postgresql()
        pg.initdb()
        pg.start()
        print(f"PostgreSQL started on port {pg.port}")
        print(f"DATABASE_URL=postgresql://{pg.user}:{pg.password}@{pg.host}:{pg.port}/{pg.dbname}")
        print("READY")
        # 保持运行
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            pg.stop()
    except Exception as e:
        print(f"FAILED: {e}")
        sys.exit(1)

if __name__ == "__main__":
    main()
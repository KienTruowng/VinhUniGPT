"""Provision the first local administrator or explicitly seed demo accounts."""

import argparse
from getpass import getpass

from sqlalchemy import text

from docsgpt.core.settings import settings
from docsgpt.security.vinhgpt_local_auth import allow_demo, normalize_username, valid_new_password
from docsgpt.storage.db.repositories.auth_events import AuthEventsRepository
from docsgpt.storage.db.repositories.vinhgpt_local_auth import LocalAuthRepository
from docsgpt.storage.db.session import db_session


def main() -> int:
    """Create accounts at the console without printing or accepting passwords as arguments."""
    parser = argparse.ArgumentParser(description="Khởi tạo tài khoản nội bộ VinhUniGPT")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--admin", metavar="USERNAME")
    mode.add_argument("--demo", action="store_true")
    args = parser.parse_args()
    if settings.AUTH_TYPE != "local":
        parser.error("Cần AUTH_TYPE=local.")
    if args.demo:
        if not allow_demo():
            parser.error("Tài khoản mẫu chỉ dùng trong môi trường development hoặc demo.")
        accounts = [("sinhvien", "123", "student"), ("giaovien", "123", "staff"), ("admin", "123", "admin")]
    else:
        username = normalize_username(args.admin)
        if username is None:
            parser.error("Tên đăng nhập phải có 3–64 ký tự ASCII, gồm chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.")
        password = getpass("Mật khẩu mới: ")
        if not valid_new_password(password) or password != getpass("Nhập lại mật khẩu: "):
            parser.error("Hai mật khẩu phải trùng nhau và có từ 12 đến 128 ký tự.")
        accounts = [(username, password, "admin")]

    with db_session() as conn:
        conn.execute(text("SELECT pg_advisory_xact_lock(hashtext('vinhgpt:seed-accounts'))"))
        repo = LocalAuthRepository(conn)
        for username, password, role in accounts:
            if repo.account(username):
                continue
            user_id = repo.create(username, password, role, demo=args.demo)
            AuthEventsRepository(conn).insert(user_id, "vinhgpt_local_account_created")
    print("Đã kiểm tra và khởi tạo các tài khoản chưa tồn tại.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

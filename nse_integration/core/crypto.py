import base64
import secrets
import hashlib
from Crypto.Cipher import AES
from Crypto.Util.Padding import pad
from core.models import TenantCredentials

def generate_nse_auth_header(creds: TenantCredentials) -> str:
    salt = secrets.token_hex(16)
    iv_bytes = secrets.token_bytes(16)
    iv_hex = iv_bytes.hex()
    random_num = str(secrets.randbelow(10000000000) + 1)

    plain_text = f"{creds.api_secret}|{random_num}".encode("utf-8")

    key_bytes = hashlib.pbkdf2_hmac(
        "sha1",
        creds.api_key.encode("utf-8"),
        bytes.fromhex(salt),
        1000,
        dklen=16
    )

    cipher = AES.new(key_bytes, AES.MODE_CBC, iv_bytes)
    encrypted_bytes = cipher.encrypt(pad(plain_text, AES.block_size))
    ciphertext_b64 = base64.b64encode(encrypted_bytes).decode("utf-8")

    aes_password = f"{iv_hex}::{salt}::{ciphertext_b64}".encode("utf-8")
    encrypted_password = base64.b64encode(aes_password).decode("utf-8")

    auth_raw = f"{creds.user_id}:{encrypted_password}".encode("utf-8")
    auth_b64 = base64.b64encode(auth_raw).decode("utf-8")
    return f"Basic {auth_b64}"

def build_nse_headers(creds: TenantCredentials) -> dict:
    return {
        "Content-Type": "application/json",
        "User-Agent": "PostmanRuntime/7.43.0",
        "Connection": "keep-alive",
        "Accept-Encoding": "gzip, deflate, br",
        "Accept-Language": "en-US",
        "Referer": "https://google.com",
        "Accept": "*/*",
        "memberId": str(creds.member_id),
        "Authorization": generate_nse_auth_header(creds)
    }

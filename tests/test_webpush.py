"""Web Push (VAPID + aes128gcm) test — Alex 2026-12-05 ~16:53 +06।

RFC 8291 §5/Appendix A known-answer vector দিয়ে crypto প্রমাণ;
encrypt→decrypt roundtrip receiver-এর চোখে; VAPID JWT verify;
endpoint allowlist/SSRF refuse। cryptography লাগে — VPS-এ চলে:
  python3 -m unittest backend.tests.test_webpush -v
"""

import hashlib
import hmac
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))

try:
    import webpush
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import (
        encode_dss_signature)
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    HAVE_CRYPTO = True
except ImportError:
    HAVE_CRYPTO = False


def _priv_from_b64(text):
    raw = webpush.b64url_decode(text)
    return ec.derive_private_key(int.from_bytes(raw, "big"),
                                 ec.SECP256R1())


@unittest.skipUnless(HAVE_CRYPTO, "cryptography নেই (VPS-এ চালান)")
class TestRfc8291Vector(unittest.TestCase):
    """RFC 8291 Section 5 example — হুবহু মিলতেই হবে।"""

    def test_known_answer(self):
        ua_public = webpush.b64url_decode(
            "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBH"
            "m4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
        auth_secret = webpush.b64url_decode("BTBZMqHH6r4Tts7J_aSIgg")
        sender_private = _priv_from_b64(
            "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")
        salt = webpush.b64url_decode("DGv6ra1nlYgDCS1FRnbzlw")
        body = webpush.encrypt_payload(
            b"When I grow up, I want to be a watermelon",
            ua_public, auth_secret,
            sender_private=sender_private, salt=salt)
        expected = webpush.b64url_decode(
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkg"
            "cy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_"
            "yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNW"
            "QexSgSxsj_Qulcy4a-fN")
        self.assertEqual(body, expected)


@unittest.skipUnless(HAVE_CRYPTO, "cryptography নেই (VPS-এ চালান)")
class TestRoundtrip(unittest.TestCase):
    def test_receiver_can_decrypt(self):
        ua_private = ec.generate_private_key(ec.SECP256R1())
        ua_public = webpush._encode_point(ua_private.public_key())
        auth_secret = bytes(range(16))
        payload = json.dumps(
            {"title": "বস, test", "body": "notification পৌঁছেছে"},
            ensure_ascii=False).encode("utf-8")
        body = webpush.encrypt_payload(payload, ua_public, auth_secret)
        # Receiver পথ (browser যা করে): header parse → ECDH → HKDF →
        # AES-GCM decrypt → 0x02 delimiter যাচাই।
        salt, record_size = body[:16], int.from_bytes(body[16:20], "big")
        idlen = body[20]
        as_public = body[21:21 + idlen]
        ciphertext = body[21 + idlen:]
        self.assertEqual(record_size, 4096)
        as_key = ec.EllipticCurvePublicKey.from_encoded_point(
            ec.SECP256R1(), as_public)
        ecdh_secret = ua_private.exchange(ec.ECDH(), as_key)
        prk_key = hmac.new(auth_secret, ecdh_secret,
                           hashlib.sha256).digest()
        ikm = webpush._hkdf_expand(
            prk_key, b"WebPush: info\x00" + ua_public + as_public, 32)
        prk = hmac.new(salt, ikm, hashlib.sha256).digest()
        cek = webpush._hkdf_expand(
            prk, b"Content-Encoding: aes128gcm\x00", 16)
        nonce = webpush._hkdf_expand(
            prk, b"Content-Encoding: nonce\x00", 12)
        plain = AESGCM(cek).decrypt(nonce, ciphertext, None)
        self.assertEqual(plain[-1], 0x02)
        self.assertEqual(plain[:-1], payload)

    def test_oversize_payload_refused(self):
        ua_private = ec.generate_private_key(ec.SECP256R1())
        with self.assertRaises(webpush.PushError):
            webpush.encrypt_payload(
                b"x" * (webpush.MAX_PAYLOAD + 1),
                webpush._encode_point(ua_private.public_key()),
                bytes(range(16)))


@unittest.skipUnless(HAVE_CRYPTO, "cryptography নেই (VPS-এ চালান)")
class TestVapidJwt(unittest.TestCase):
    def test_jwt_verifies_with_public_key(self):
        pem, public_b64 = webpush.generate_vapid_keypair()
        from cryptography.hazmat.primitives import serialization
        key = serialization.load_pem_private_key(pem, None)
        auth = webpush.vapid_authorization(
            "https://fcm.googleapis.com/fcm/send/abc123",
            key, public_b64, now=1700000000)
        self.assertTrue(auth.startswith("vapid t="))
        jwt = auth.split("t=", 1)[1].split(",", 1)[0]
        head_b64, claims_b64, sig_b64 = jwt.split(".")
        header = json.loads(webpush.b64url_decode(head_b64))
        claims = json.loads(webpush.b64url_decode(claims_b64))
        self.assertEqual(header, {"typ": "JWT", "alg": "ES256"})
        self.assertEqual(claims["aud"], "https://fcm.googleapis.com")
        self.assertEqual(claims["exp"], 1700000000 + 12 * 3600)
        self.assertTrue(claims["sub"].startswith("https://"))
        raw_sig = webpush.b64url_decode(sig_b64)
        self.assertEqual(len(raw_sig), 64)
        der = encode_dss_signature(
            int.from_bytes(raw_sig[:32], "big"),
            int.from_bytes(raw_sig[32:], "big"))
        # ভুল signature হলে exception — verify সফল মানেই ঠিক।
        key.public_key().verify(
            der, f"{head_b64}.{claims_b64}".encode("ascii"),
            ec.ECDSA(hashes.SHA256()))
        # k= অংশে public key হুবহু
        self.assertIn(f"k={public_b64}", auth)
        self.assertEqual(len(webpush.b64url_decode(public_b64)), 65)


@unittest.skipUnless(HAVE_CRYPTO, "cryptography নেই (VPS-এ চালান)")
class TestEndpointValidation(unittest.TestCase):
    def test_known_push_hosts_accepted(self):
        for url in (
                "https://fcm.googleapis.com/fcm/send/abc:def-123",
                "https://updates.push.services.mozilla.com/wpush/v2/xyz",
                "https://web.push.apple.com/QABC123",
                "https://db5p.notify.windows.com/w/?token=abc"):
            self.assertEqual(webpush.validate_endpoint(url), url)

    def test_ssrf_and_bad_endpoints_refused(self):
        for url in (
                "http://fcm.googleapis.com/fcm/send/abc",      # http
                "https://evil.example.com/push/abc",           # অচেনা host
                "https://fcm.googleapis.com.evil.com/x",       # suffix trick
                "https://127.0.0.1/admin",                     # IP literal
                "https://user:pass@fcm.googleapis.com/x",      # credential
                "https://fcm.googleapis.com:8443/x",           # অচেনা port
                "https://fcm.googleapis.com/",                 # path নেই
                "not-a-url", "", None, 42):
            with self.assertRaises(webpush.PushError, msg=str(url)):
                webpush.validate_endpoint(url)

    def test_bad_subscription_keys_refused(self):
        ua_private = ec.generate_private_key(ec.SECP256R1())
        good_pub = webpush.b64url_encode(
            webpush._encode_point(ua_private.public_key()))
        good_auth = webpush.b64url_encode(bytes(range(16)))
        ua_public, auth_secret = webpush.validate_subscription_keys(
            good_pub, good_auth)
        self.assertEqual(len(ua_public), 65)
        self.assertEqual(len(auth_secret), 16)
        for pub, auth in (
                (webpush.b64url_encode(b"\x04" + b"\x01" * 64),
                 good_auth),                       # curve-এ নেই
                (good_pub, webpush.b64url_encode(b"short")),
                ("!!!", good_auth),
                (good_pub, "")):
            with self.assertRaises(webpush.PushError):
                webpush.validate_subscription_keys(pub, auth)


if __name__ == "__main__":
    unittest.main()

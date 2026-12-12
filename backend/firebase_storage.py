import json
import os
import uuid
from datetime import timedelta
from typing import Any, Dict, List

_firebase_app = None


def _get_bucket():
    """Initialize Firebase Admin lazily from FIREBASE_CREDENTIALS_JSON and FIREBASE_STORAGE_BUCKET."""
    global _firebase_app
    bucket_name = (os.environ.get("FIREBASE_STORAGE_BUCKET") or "").strip()
    cred_env = (os.environ.get("FIREBASE_CREDENTIALS_JSON") or "").strip()
    if not bucket_name or not cred_env:
        return None

    import firebase_admin
    from firebase_admin import credentials, storage

    if _firebase_app is None:
        if cred_env.startswith("{"):
            cred_dict = json.loads(cred_env)
            cred = credentials.Certificate(cred_dict)
        else:
            cred = credentials.Certificate(cred_env)
        _firebase_app = firebase_admin.initialize_app(cred, {"storageBucket": bucket_name})

    return storage.bucket(bucket_name, app=_firebase_app)


def cloud_status() -> Dict[str, Any]:
    bucket_name = (os.environ.get("FIREBASE_STORAGE_BUCKET") or "").strip()
    cred_env = (os.environ.get("FIREBASE_CREDENTIALS_JSON") or "").strip()
    configured = bool(bucket_name and cred_env)
    return {
        "configured": configured,
        "provider": "firebase_storage",
        "bucket": bucket_name if configured else None,
    }


def upload_to_firebase(file_bytes: bytes, filename: str, content_type: str = "application/octet-stream") -> Dict[str, Any]:
    bucket = _get_bucket()
    if bucket is None:
        raise RuntimeError(
            "Firebase Storage is not configured. Set FIREBASE_STORAGE_BUCKET and FIREBASE_CREDENTIALS_JSON environment variables."
        )
    safe_name = os.path.basename(filename or "file.bin").replace(" ", "_")
    blob_name = f"universal-studio-pro/{uuid.uuid4().hex[:12]}_{safe_name}"
    blob = bucket.blob(blob_name)
    blob.upload_from_string(file_bytes, content_type=content_type)
    url = blob.generate_signed_url(version="v4", expiration=timedelta(days=7), method="GET")
    return {
        "blob_name": blob_name,
        "filename": safe_name,
        "size_bytes": len(file_bytes),
        "content_type": content_type,
        "download_url": url,
    }


def list_firebase_files(limit: int = 50) -> List[Dict[str, Any]]:
    bucket = _get_bucket()
    if bucket is None:
        return []
    blobs = bucket.list_blobs(prefix="universal-studio-pro/", max_results=limit)
    items: List[Dict[str, Any]] = []
    for b in blobs:
        if b.name.endswith("/"):
            continue
        url = b.generate_signed_url(version="v4", expiration=timedelta(hours=12), method="GET")
        items.append(
            {
                "blob_name": b.name,
                "filename": b.name.split("_", 1)[-1] if "_" in b.name else os.path.basename(b.name),
                "size_bytes": int(b.size or 0),
                "updated": b.updated.isoformat() if b.updated else "",
                "download_url": url,
            }
        )
    items.sort(key=lambda x: x["updated"], reverse=True)
    return items


def delete_firebase_file(blob_name: str) -> bool:
    bucket = _get_bucket()
    if bucket is None:
        raise RuntimeError("Firebase Storage is not configured.")
    if not blob_name.startswith("universal-studio-pro/"):
        raise ValueError("Invalid blob path.")
    blob = bucket.blob(blob_name)
    if blob.exists():
        blob.delete()
        return True
    return False

from __future__ import annotations

import os
import uuid
import time
import mimetypes
import logging
from datetime import datetime
from typing import Dict, Any, Tuple

from flask import Flask, request, jsonify, send_from_directory
from werkzeug.utils import secure_filename
from werkzeug.exceptions import HTTPException

try:
    from flask_cors import CORS
    HAS_CORS = True
except Exception:
    HAS_CORS = False


API_VERSION = "2.3.0"
SERVICE_NAME = "rice-blast-detection-api"

API_PREFIX = "/api"
UPLOAD_DIR = "uploads"

MAX_FILE_SIZE_MB = 10
MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024

ALLOWED_EXTENSIONS: Tuple[str, ...] = ("png", "jpg", "jpeg", "webp", "bmp")
ALLOWED_MIME_TYPES: Tuple[str, ...] = ("image/png", "image/jpeg", "image/webp", "image/bmp")

START_TIME = time.time()


app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE_SIZE_BYTES

# ✅ Better CORS (still open for dev, but includes common headers)
if HAS_CORS:
    CORS(
        app,
        resources={r"/*": {"origins": "*"}},
        supports_credentials=False,
        allow_headers=["Content-Type", "Authorization", "X-Request-ID"],
        methods=["GET", "POST", "OPTIONS"],
        max_age=86400,
    )

os.makedirs(UPLOAD_DIR, exist_ok=True)

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger(SERVICE_NAME)


def now_iso() -> str:
    return datetime.utcnow().isoformat() + "Z"


def uptime_seconds() -> int:
    return int(time.time() - START_TIME)


def ok_response(data: Dict[str, Any], status: int = 200):
    return jsonify({"ok": True, **data}), status


def error_response(message: str, status: int = 400, **extra):
    payload = {
        "ok": False,
        "error": {"message": message, "status": status, "timestamp": now_iso()},
    }
    if extra:
        payload["error"].update(extra)
    return jsonify(payload), status


def allowed_extension(filename: str) -> bool:
    if "." not in filename:
        return False
    ext = filename.rsplit(".", 1)[1].lower()
    return ext in ALLOWED_EXTENSIONS


def sniff_mime(filename: str) -> str:
    mime, _ = mimetypes.guess_type(filename)
    return (mime or "").lower()


def generate_analysis_id() -> str:
    return f"analysis_{datetime.utcnow().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}"


def save_uploaded_file(file_storage) -> Tuple[str, str, int, bytes]:
    """
    Saves uploaded file safely.
    Returns: (saved_filename, filepath, size_bytes, file_bytes)

    ✅ Fix: we return file_bytes so we DON'T re-open the file from disk just to analyze.
    ✅ Fix: we read the stream once (file_storage.read()) and then write it.
    """
    original_name = file_storage.filename or "image"
    safe_name = secure_filename(original_name)

    if "." not in safe_name:
        safe_name += ".jpg"

    ext = safe_name.rsplit(".", 1)[1].lower()
    unique_name = f"{datetime.utcnow().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}.{ext}"
    filepath = os.path.join(UPLOAD_DIR, unique_name)

    file_bytes = file_storage.read()
    size_bytes = len(file_bytes)

    with open(filepath, "wb") as f:
        f.write(file_bytes)

    return unique_name, filepath, size_bytes, file_bytes


def mock_analyze(file_bytes: bytes) -> Dict[str, Any]:
    """
    Replace this with your ML model later.
    Keep output stable so frontend is consistent.

    ✅ Updated to sometimes return healthy (so UI can show both outcomes)
    """
    base = (len(file_bytes) % 100) / 100.0
    confidence = 0.75 + (base * 0.20)  # 0.75 to 0.95

    # simple deterministic-ish split
    is_healthy = (len(file_bytes) % 7) in (0, 1)

    if is_healthy:
        return {
            "disease": "healthy",
            "confidence": round(min(0.98, confidence + 0.03), 2),
            "severity": "none",
            "description": "No disease detected. Leaf appears healthy.",
            "symptoms": [
                "Uniform green coloration",
                "No visible lesions",
                "No necrotic patches"
            ],
            "affected_area_percentage": 0.0,
            "risk_level": "low"
        }

    return {
        "disease": "rice_blast",
        "confidence": round(confidence, 2),
        "severity": "medium",
        "description": "Rice blast disease detected with moderate severity",
        "symptoms": [
            "Diamond-shaped lesions on leaves",
            "Gray centers with brown margins",
            "Lesions on leaf collar"
        ],
        "affected_area_percentage": 15.5,
        "risk_level": "high"
    }


def ui_format(prediction: Dict[str, Any], analysis_id: str, timestamp: str, image_url: str) -> Dict[str, Any]:
    """
    UI-friendly format for your script.js.
    Your frontend expects:
      type: healthy | riceBlast
      confidence: 0..100
      symptoms, recommendations, treatment, riskLevel, timestamp, analysisId, modelVersion
    """
    disease = (prediction.get("disease") or "").lower().strip()
    severity = (prediction.get("severity") or "medium").lower().strip()
    risk = (prediction.get("risk_level") or "high").lower().strip()

    ui_type = "healthy" if disease == "healthy" else "riceBlast"

    # confidence in API is 0..1 or 0..100? Here we support both
    raw_conf = prediction.get("confidence", 0.0)
    try:
        raw_conf_f = float(raw_conf)
    except Exception:
        raw_conf_f = 0.0

    if raw_conf_f <= 1.0:
        confidence_pct = int(round(raw_conf_f * 100))
    else:
        confidence_pct = int(round(raw_conf_f))

    confidence_pct = max(0, min(100, confidence_pct))

    severity_level = 0 if severity in ("none", "healthy") else 1 if severity in ("low",) else 2

    risk_level = "Low" if risk == "low" else "Medium" if risk == "medium" else "Critical"

    recommendations = (
        [
            "Apply fungicide treatment within 24 hours",
            "Remove severely infected plants",
            "Reduce nitrogen fertilizer application",
            "Improve field drainage",
            "Maintain proper plant spacing",
        ]
        if ui_type != "healthy"
        else [
            "Continue regular monitoring",
            "Maintain balanced fertilization",
            "Use preventive measures during high humidity",
        ]
    )

    return {
        "type": ui_type,
        "confidence": confidence_pct,
        "symptoms": prediction.get("symptoms", []),
        "recommendations": recommendations,
        "treatment": prediction.get("description", ""),
        "riskLevel": risk_level,
        "severityLevel": severity_level,
        "detectedFeatures": [],
        "processingTime": 0,
        "timestamp": timestamp,
        "analysisId": analysis_id,
        "modelVersion": f"Flask-API-{API_VERSION}",
        "imageUrl": image_url,
    }


# ✅ OPTIONS handler helps some setups (especially when CORS library missing)
@app.route(f"{API_PREFIX}/analyze", methods=["OPTIONS"])
def analyze_preflight():
    return ("", 204)


@app.route("/", methods=["GET"])
def home():
    return ok_response(
        {
            "message": "Rice Blast Disease Detection API",
            "version": API_VERSION,
            "status": "running",
            "api_root": f"http://localhost:5000{API_PREFIX}",
            "endpoints": [
                "GET  /api",
                "GET  /api/health",
                "GET  /api/info",
                "POST /api/auth/register",
                "POST /api/auth/login",
                "POST /api/analyze",
                "GET  /api/diseases",
                "GET  /uploads/<filename>",
            ],
        }
    )


@app.route(f"{API_PREFIX}", methods=["GET"])
def api_root():
    return ok_response(
        {
            "api": "Rice Blast Disease Detection",
            "version": API_VERSION,
            "status": "active",
            "endpoints": {
                "system": [
                    {"method": "GET", "path": "/api/health", "description": "Health check"},
                    {"method": "GET", "path": "/api/info", "description": "System information"},
                ],
                "authentication": [
                    {"method": "POST", "path": "/api/auth/register", "description": "Register new user"},
                    {"method": "POST", "path": "/api/auth/login", "description": "User login"},
                ],
                "analysis": [{"method": "POST", "path": "/api/analyze", "description": "Analyze rice leaf image"}],
                "data": [
                    {"method": "GET", "path": "/api/diseases", "description": "List supported diseases"},
                    {"method": "GET", "path": "/uploads/<filename>", "description": "Access uploaded images"},
                ],
            },
            "quick_start": "Visit /api/health to check if API is running",
        }
    )


@app.route(f"{API_PREFIX}/health", methods=["GET"])
def health_check():
    return ok_response(
        {
            "status": "healthy",
            "service": SERVICE_NAME,
            "timestamp": now_iso(),
            "uptime_seconds": uptime_seconds(),
            "version": API_VERSION,
        }
    )


@app.route(f"{API_PREFIX}/info", methods=["GET"])
def system_info():
    return ok_response(
        {
            "name": "Rice Blast Disease Detection API",
            "version": API_VERSION,
            "description": "Machine learning API for detecting rice blast disease from leaf images",
            "author": "Rice Blast Detection Team",
            "features": [
                "Image upload and analysis",
                "Disease detection using ML models",
                "Severity assessment",
                "Treatment recommendations",
                "User management",
                "Analysis history",
            ],
            "requirements": {
                "image_formats": list(ALLOWED_EXTENSIONS),
                "max_file_size": f"{MAX_FILE_SIZE_MB}MB",
                "authentication": "JWT tokens for protected endpoints (not implemented fully)",
            },
        }
    )


@app.route(f"{API_PREFIX}/auth/register", methods=["POST"])
def register():
    """
    Demo register (placeholder).
    In production: hash passwords + store in DB + validate unique username/email.
    """
    try:
        data = request.get_json(silent=True)
        if not data:
            return error_response("No data provided", 400)

        username = (data.get("username") or "").strip()
        password = data.get("password") or ""
        email = (data.get("email") or "").strip()

        if not username or not password:
            return error_response("Username and password are required", 400)

        if len(password) < 6:
            return error_response("Password must be at least 6 characters", 400)

        user_id = 1

        return ok_response(
            {
                "message": "User registered successfully (demo)",
                "user": {"id": user_id, "username": username, "email": email, "created_at": now_iso()},
            },
            status=201,
        )

    except Exception as e:
        logger.exception("Register failed: %s", str(e))
        return error_response("Registration failed", 500)


@app.route(f"{API_PREFIX}/auth/login", methods=["POST"])
def login():
    """
    Demo login (placeholder).
    In production: verify hash + create JWT.
    """
    try:
        data = request.get_json(silent=True)
        if not data:
            return error_response("No data provided", 400)

        username = (data.get("username") or "").strip()
        password = data.get("password") or ""

        if not username or not password:
            return error_response("Username and password are required", 400)

        if username == "demo" and password == "demo123":
            return ok_response(
                {
                    "message": "Login successful",
                    "access_token": "mock_jwt_token_here",
                    "token_type": "bearer",
                    "expires_in": 3600,
                    "user": {"id": 1, "username": username, "role": "user"},
                }
            )

        return error_response("Invalid credentials", 401)

    except Exception as e:
        logger.exception("Login failed: %s", str(e))
        return error_response("Login failed", 500)


@app.route(f"{API_PREFIX}/analyze", methods=["POST"])
def analyze_image():
    """
    Analyze rice leaf image.
    Currently uses mock prediction.
    Replace mock_analyze() with real ML inference later.
    """
    try:
        if "image" not in request.files:
            return error_response("No image file provided. Use form-data key: image", 400)

        file = request.files["image"]
        if not file or not file.filename:
            return error_response("No image selected", 400)

        if not allowed_extension(file.filename):
            return error_response("Invalid file type", 400, allowed=list(ALLOWED_EXTENSIONS))

        browser_mime = (file.mimetype or "").lower()
        guessed_mime = sniff_mime(file.filename)

        if browser_mime and browser_mime not in ALLOWED_MIME_TYPES:
            return error_response("Invalid MIME type", 400, received=browser_mime, allowed=list(ALLOWED_MIME_TYPES))

        if guessed_mime and guessed_mime not in ALLOWED_MIME_TYPES:
            logger.warning("MIME mismatch filename=%s guessed=%s", file.filename, guessed_mime)

        saved_filename, filepath, size_bytes, file_bytes = save_uploaded_file(file)

        if size_bytes == 0:
            try:
                os.remove(filepath)
            except Exception:
                pass
            return error_response("Uploaded file is empty", 400)

        analysis_id = generate_analysis_id()
        timestamp = now_iso()

        # ✅ analyze from in-memory bytes (no second disk read)
        prediction = mock_analyze(file_bytes)

        result = {
            "analysis_id": analysis_id,
            "timestamp": timestamp,
            "status": "completed",
            "prediction": prediction,
            "recommendations": {
                "immediate_actions": ["Apply fungicide treatment within 24 hours", "Remove severely infected plants"],
                "cultural_practices": [
                    "Reduce nitrogen fertilizer application",
                    "Improve field drainage",
                    "Maintain proper plant spacing",
                ],
                "fungicides": [
                    {"name": "Tricyclazole", "dosage": "0.5-0.75 g/L", "frequency": "Every 10-14 days"},
                    {"name": "Isoprothiolane", "dosage": "1.0 g/L", "frequency": "Every 7 days"},
                ],
            },
            "image_info": {
                "filename": file.filename,
                "saved_filename": saved_filename,
                "size_kb": round(size_bytes / 1024, 2),
                "uploaded_at": timestamp,
                "saved_path": f"/uploads/{saved_filename}",
            },
        }

        ui = ui_format(
            prediction=prediction,
            analysis_id=analysis_id,
            timestamp=timestamp,
            image_url=result["image_info"]["saved_path"],
        )

        logger.info("Analyze done | id=%s | saved=%s | size=%d", analysis_id, saved_filename, size_bytes)

        return ok_response({"result": result, "ui": ui})

    except Exception as e:
        logger.exception("Analysis failed: %s", str(e))
        return error_response(f"Analysis failed: {str(e)}", 500)


@app.route(f"{API_PREFIX}/diseases", methods=["GET"])
def get_diseases():
    diseases = [
        {
            "id": "healthy",
            "name": "Healthy Rice Plant",
            "description": "No disease detected. Plant is healthy.",
            "common_name": "Healthy",
            "scientific_name": "None",
            "symptoms": [],
            "prevention": "Continue good agricultural practices",
            "severity_levels": ["none"],
        },
        {
            "id": "rice_blast",
            "name": "Rice Blast",
            "description": "Fungal disease causing diamond-shaped lesions on leaves and stems.",
            "common_name": "Blast",
            "scientific_name": "Magnaporthe oryzae",
            "symptoms": [
                "Diamond-shaped lesions with gray centers",
                "Brown or reddish margins",
                "Lesion coalescence in severe cases",
                "Collar rot",
            ],
            "prevention": "Use resistant varieties, balanced fertilization",
            "severity_levels": ["low", "medium", "high"],
        },
        {
            "id": "brown_spot",
            "name": "Brown Spot",
            "description": "Fungal disease causing circular brown spots on leaves.",
            "common_name": "Brown Spot",
            "scientific_name": "Cochliobolus miyabeanus",
            "symptoms": [
                "Small circular brown spots",
                "Yellow halos around spots",
                "Multiple lesions per leaf",
                "Leaf blighting in severe cases",
            ],
            "prevention": "Proper fertilization, field sanitation",
            "severity_levels": ["low", "medium"],
        },
        {
            "id": "bacterial_blight",
            "name": "Bacterial Blight",
            "description": "Bacterial disease causing yellowing and wilting of leaves.",
            "common_name": "Blight",
            "scientific_name": "Xanthomonas oryzae",
            "symptoms": [
                "Yellow to white lesions along leaf margins",
                "Water-soaked appearance",
                "Leaf wilting",
                "Yellow striping",
            ],
            "prevention": "Use certified disease-free seeds",
            "severity_levels": ["low", "medium", "high"],
        },
    ]

    return ok_response({"count": len(diseases), "diseases": diseases})


@app.route("/uploads/<filename>", methods=["GET"])
def serve_uploaded_file(filename):
    try:
        return send_from_directory(UPLOAD_DIR, filename)
    except FileNotFoundError:
        return error_response("File not found", 404)


@app.errorhandler(HTTPException)
def handle_http_exception(e: HTTPException):
    return error_response(e.description, e.code or 500)


@app.errorhandler(404)
def not_found(_):
    return error_response(
        "Endpoint not found",
        404,
        available_endpoints=[
            "GET  /",
            "GET  /api",
            "GET  /api/health",
            "GET  /api/info",
            "POST /api/auth/register",
            "POST /api/auth/login",
            "POST /api/analyze",
            "GET  /api/diseases",
            "GET  /uploads/<filename>",
        ],
    )


@app.errorhandler(405)
def method_not_allowed(_):
    return error_response("Method not allowed", 405)


@app.errorhandler(Exception)
def handle_exception(e: Exception):
    logger.exception("Unhandled error: %s", str(e))
    return error_response("Internal server error", 500)


if __name__ == "__main__":
    os.makedirs(UPLOAD_DIR, exist_ok=True)

    print("=" * 60)
    print(" Rice Blast Disease Detection API")
    print("=" * 60)
    print(" Server starting at: http://localhost:5000")
    print(" Health check:       http://localhost:5000/api/health")
    print(" API Docs:           http://localhost:5000/api")
    print("=" * 60)
    print("\n Ready to accept requests...")
    print("=" * 60)

    # ✅ threaded=True is fine for dev. For production use gunicorn/uwsgi.
    app.run(host="0.0.0.0", port=5000, debug=True, threaded=True)

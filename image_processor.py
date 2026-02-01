import cv2
import numpy as np
import tensorflow as tf
from tensorflow import keras
from sklearn.preprocessing import LabelEncoder
from datetime import datetime
import logging
import warnings

warnings.filterwarnings("ignore")

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


class RiceBlastDetector:
    """Advanced Rice Blast Disease Detector using CNN + handcrafted features fallback"""

    def __init__(self, model_path=None):
        self.model_path = model_path
        self.model = None

        self.class_names = ["healthy", "severe_blast", "not_rice_leaf"]

        self.label_encoder = LabelEncoder()
        self.label_encoder.fit(self.class_names)

        self.disease_info = {
            "healthy": {
                "name": "Healthy Rice Leaf",
                "description": "Leaf appears healthy with no visible disease symptoms.",
                "symptoms": [
                    "Uniform green coloration",
                    "No visible spots or lesions",
                    "Smooth leaf surface",
                    "Proper leaf structure",
                    "No fungal growth",
                ],
                "recommendations": [
                    "Continue regular monitoring",
                    "Maintain optimal irrigation",
                    "Apply preventive fungicides",
                    "Ensure balanced fertilization",
                    "Monitor weather conditions",
                ],
                "treatment": "No treatment required. Maintain preventive care.",
                "severity": "None",
                "risk_level": "Low",
                "confidence_threshold": 0.85,
                "color": "#27ae60",
                "icon": "fa-check-circle",
            },
            "severe_blast": {
                "name": "Rice Blast",
                "description": "Blast infection caused by Magnaporthe oryzae with significant damage.",
                "symptoms": [
                    "Large diamond-shaped lesions (>5mm)",
                    "Gray centers with reddish-brown margins",
                    "Lesions coalescing into necrotic areas",
                    "Severe wilting and drying",
                    "Possible fungal growth on lesions",
                ],
                "recommendations": [
                    "Immediate fungicide application (Isoprothiolane 40% EC or recommended local product)",
                    "Isolate infected field sections if possible",
                    "Reduce excess nitrogen fertilization",
                    "Remove heavily infected plant debris",
                    "Monitor nearby plants daily",
                ],
                "treatment": "Urgent treatment recommended. Consult your local agriculture office for approved fungicides.",
                "severity": "High",
                "risk_level": "Critical",
                "confidence_threshold": 0.75,
                "color": "#e74c3c",
                "icon": "fa-skull-crossbones",
            },
            "not_rice_leaf": {
                "name": "Not a Rice Leaf",
                "description": "Image does not appear to be a rice leaf (or quality is too low).",
                "symptoms": [
                    "Incorrect leaf shape or venation",
                    "Wrong color palette",
                    "May be different crop type",
                    "Non-plant image",
                    "Poor image quality",
                ],
                "recommendations": [
                    "Upload clear rice leaf images",
                    "Ensure proper lighting and focus",
                    "Capture entire leaf surface",
                    "Avoid images with multiple objects",
                    "Check image quality before upload",
                ],
                "treatment": "Please upload a proper rice leaf image for accurate diagnosis.",
                "severity": "Unknown",
                "risk_level": "N/A",
                "confidence_threshold": 0.65,
                "color": "#3498db",
                "icon": "fa-question-circle",
            },
        }

        # Feature extraction parameters
        self.feature_params = {
            "histogram_bins": 256,
            "texture_window": 5,
            "color_spaces": ["RGB", "HSV", "LAB"],
            "min_contour_area": 150,
            "max_contour_area": 10_000_000,
        }

    # ---------------------------
    # Model
    # ---------------------------
    def load_model(self):
        """Load pre-trained CNN model (if provided)."""
        try:
            if self.model_path and tf.io.gfile.exists(self.model_path):
                logger.info(f"Loading model from {self.model_path}")
                self.model = keras.models.load_model(self.model_path)
                logger.info("Model loaded successfully")
            else:
                logger.warning("Model file not found. Using feature-based fallback.")
                self.model = None
        except Exception as e:
            logger.error(f"Error loading model: {str(e)}")
            self.model = None

    def check_model_status(self):
        return self.model is not None

    # ---------------------------
    # Preprocess
    # ---------------------------
    def preprocess_image(self, image_bgr, target_size=(224, 224)):
        """Preprocess image for CNN input."""
        try:
            if image_bgr is None:
                return None

            # Ensure 3 channels
            if len(image_bgr.shape) == 2:
                image_bgr = cv2.cvtColor(image_bgr, cv2.COLOR_GRAY2BGR)

            resized = cv2.resize(image_bgr, target_size, interpolation=cv2.INTER_AREA)
            rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB)

            normalized = rgb.astype("float32") / 255.0
            processed = np.expand_dims(normalized, axis=0)
            return processed
        except Exception as e:
            logger.error(f"Preprocessing error: {str(e)}")
            return None

    # ---------------------------
    # Feature extraction
    # ---------------------------
    def extract_features(self, image_bgr):
        """Extract handcrafted features from image."""
        features = {}

        try:
            if image_bgr is None:
                return features

            # Color histograms in different color spaces
            for color_space in self.feature_params["color_spaces"]:
                if color_space == "RGB":
                    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
                    hist = self._calculate_histogram(rgb)
                elif color_space == "HSV":
                    hsv = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2HSV)
                    hist = self._calculate_histogram(hsv)
                elif color_space == "LAB":
                    lab = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2LAB)
                    hist = self._calculate_histogram(lab)
                else:
                    continue

                features[f"hist_{color_space.lower()}"] = hist

            # Texture (GLCM)
            features.update(self._extract_texture_features(image_bgr))

            # Shape
            features.update(self._extract_shape_features(image_bgr))

            # Color stats
            features.update(self._extract_color_statistics(image_bgr))

            # Disease-specific features
            features.update(self._extract_disease_features(image_bgr))

        except Exception as e:
            logger.error(f"Feature extraction error: {str(e)}")

        return features

    def _calculate_histogram(self, image, bins=256):
        """Calculate histogram for each channel."""
        hist = []
        try:
            ch = image.shape[2] if len(image.shape) == 3 else 1
            if ch == 1:
                channel_hist = cv2.calcHist([image], [0], None, [bins], [0, 256])
                cv2.normalize(channel_hist, channel_hist)
                return channel_hist.flatten().tolist()

            for i in range(ch):
                channel_hist = cv2.calcHist([image], [i], None, [bins], [0, 256])
                cv2.normalize(channel_hist, channel_hist)
                hist.extend(channel_hist.flatten().tolist())
        except Exception:
            pass
        return hist

    # ---------------------------
    # Texture features (GLCM)
    # ---------------------------
    def _extract_texture_features(self, image_bgr):
        features = {}
        try:
            gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
            glcm = self._calculate_glcm(gray)

            # Precompute indices
            i = np.arange(glcm.shape[0])
            j = np.arange(glcm.shape[1])
            ii, jj = np.meshgrid(i, j, indexing="ij")

            features["contrast"] = float(np.sum((ii - jj) ** 2 * glcm))
            features["dissimilarity"] = float(np.sum(np.abs(ii - jj) * glcm))
            features["homogeneity"] = float(np.sum(glcm / (1.0 + (ii - jj) ** 2)))
            features["energy"] = float(np.sum(glcm**2))
            features["correlation"] = float(self._calculate_correlation(glcm))

        except Exception as e:
            logger.error(f"Texture extraction error: {str(e)}")

        return features

    def _calculate_glcm(self, gray, distances=(1,), angles=(0,)):
        """
        Tries skimage graycomatrix. If unavailable, returns zeros.
        """
        try:
            from skimage.feature import graycomatrix  # optional dependency

            # Reduce levels for speed/memory if needed (256 works but can be heavy)
            # We'll keep 256 since your code expects it.
            glcm = graycomatrix(
                gray,
                distances=list(distances),
                angles=list(angles),
                levels=256,
                symmetric=True,
                normed=True,
            )
            return glcm[:, :, 0, 0]
        except Exception:
            # Safe fallback
            return np.zeros((256, 256), dtype=np.float32)

    def _calculate_correlation(self, glcm):
        try:
            i = np.arange(glcm.shape[0])
            j = np.arange(glcm.shape[1])
            ii, jj = np.meshgrid(i, j, indexing="ij")

            mean_i = np.sum(ii * glcm)
            mean_j = np.sum(jj * glcm)
            std_i = np.sqrt(np.sum((ii - mean_i) ** 2 * glcm))
            std_j = np.sqrt(np.sum((jj - mean_j) ** 2 * glcm))

            denom = std_i * std_j
            if denom > 0:
                return np.sum((ii - mean_i) * (jj - mean_j) * glcm) / denom
            return 0.0
        except Exception:
            return 0.0

    # ---------------------------
    # Shape features
    # ---------------------------
    def _extract_shape_features(self, image_bgr):
        features = {}
        try:
            # Better than raw Otsu: make a leaf-ish mask first
            hsv = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2HSV)
            lower_green = np.array([25, 30, 30])
            upper_green = np.array([95, 255, 255])
            leaf_mask = cv2.inRange(hsv, lower_green, upper_green)

            kernel = np.ones((5, 5), np.uint8)
            leaf_mask = cv2.morphologyEx(leaf_mask, cv2.MORPH_OPEN, kernel, iterations=1)
            leaf_mask = cv2.morphologyEx(leaf_mask, cv2.MORPH_CLOSE, kernel, iterations=2)

            contours, _ = cv2.findContours(leaf_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

            if not contours:
                return features

            largest = max(contours, key=cv2.contourArea)
            area = float(cv2.contourArea(largest))

            if not (self.feature_params["min_contour_area"] < area < self.feature_params["max_contour_area"]):
                return features

            perimeter = float(cv2.arcLength(largest, True))
            features["contour_area"] = area
            features["contour_perimeter"] = perimeter

            features["circularity"] = float((4.0 * np.pi * area) / (perimeter**2)) if perimeter > 0 else 0.0

            x, y, w, h = cv2.boundingRect(largest)
            features["bbox_w"] = int(w)
            features["bbox_h"] = int(h)
            features["aspect_ratio"] = float(w / h) if h > 0 else 0.0
            features["extent"] = float(area / (w * h)) if (w * h) > 0 else 0.0

            moments = cv2.moments(largest)
            hu = cv2.HuMoments(moments).flatten()

            # Safe Hu moments log transform
            eps = 1e-12
            for i, v in enumerate(hu):
                features[f"hu_moment_{i}"] = float(-np.sign(v) * np.log10(max(abs(v), eps)))

        except Exception as e:
            logger.error(f"Shape extraction error: {str(e)}")

        return features

    # ---------------------------
    # Color statistics
    # ---------------------------
    def _extract_color_statistics(self, image_bgr):
        features = {}
        try:
            hsv = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2HSV)
            lab = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2LAB)

            channels = [
                ("b", image_bgr[:, :, 0]),
                ("g", image_bgr[:, :, 1]),
                ("r", image_bgr[:, :, 2]),
                ("h", hsv[:, :, 0]),
                ("s", hsv[:, :, 1]),
                ("v", hsv[:, :, 2]),
                ("l", lab[:, :, 0]),
                ("a", lab[:, :, 1]),
                ("b_lab", lab[:, :, 2]),
            ]

            for name, ch in channels:
                features[f"{name}_mean"] = float(np.mean(ch))
                features[f"{name}_std"] = float(np.std(ch))
                features[f"{name}_skew"] = float(self._calculate_skewness(ch))
                features[f"{name}_kurtosis"] = float(self._calculate_kurtosis(ch))

        except Exception as e:
            logger.error(f"Color statistics error: {str(e)}")

        return features

    def _calculate_skewness(self, data):
        """Skewness for 2D arrays safely."""
        x = np.asarray(data, dtype=np.float32).ravel()
        n = x.size
        if n < 2:
            return 0.0
        mean = float(np.mean(x))
        std = float(np.std(x))
        if std == 0:
            return 0.0
        return float(np.mean(((x - mean) / std) ** 3))

    def _calculate_kurtosis(self, data):
        """Excess kurtosis for 2D arrays safely."""
        x = np.asarray(data, dtype=np.float32).ravel()
        n = x.size
        if n < 2:
            return 0.0
        mean = float(np.mean(x))
        std = float(np.std(x))
        if std == 0:
            return 0.0
        return float(np.mean(((x - mean) / std) ** 4) - 3.0)

    # ---------------------------
    # Disease features (spots, coverage)
    # ---------------------------
    def _extract_disease_features(self, image_bgr):
        features = {}
        try:
            hsv = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2HSV)

            # lesion-ish ranges (tunable)
            lower_brown = np.array([8, 40, 20])
            upper_brown = np.array([30, 255, 220])

            lower_yellow = np.array([18, 80, 80])
            upper_yellow = np.array([45, 255, 255])

            mask_brown = cv2.inRange(hsv, lower_brown, upper_brown)
            mask_yellow = cv2.inRange(hsv, lower_yellow, upper_yellow)

            disease_mask = cv2.bitwise_or(mask_brown, mask_yellow)

            # Keep within likely-leaf area (green mask) to reduce false positives
            lower_green = np.array([25, 30, 30])
            upper_green = np.array([95, 255, 255])
            leaf_mask = cv2.inRange(hsv, lower_green, upper_green)
            disease_mask = cv2.bitwise_and(disease_mask, leaf_mask)

            kernel = np.ones((3, 3), np.uint8)
            disease_mask = cv2.morphologyEx(disease_mask, cv2.MORPH_OPEN, kernel, iterations=1)
            disease_mask = cv2.morphologyEx(disease_mask, cv2.MORPH_CLOSE, kernel, iterations=2)

            total_pixels = int(image_bgr.shape[0] * image_bgr.shape[1])
            disease_pixels = int(cv2.countNonZero(disease_mask))

            features["disease_coverage"] = float(disease_pixels / total_pixels) if total_pixels > 0 else 0.0

            contours, _ = cv2.findContours(disease_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            if contours:
                areas = [float(cv2.contourArea(c)) for c in contours if cv2.contourArea(c) > 10]
                features["num_spots"] = int(len(areas))
                features["avg_spot_area"] = float(np.mean(areas)) if areas else 0.0
                features["max_spot_area"] = float(np.max(areas)) if areas else 0.0
                features["spot_size_variance"] = float(np.var(areas)) if len(areas) > 1 else 0.0

                # Spot distribution (centroid distances)
                centroids = []
                for c in contours:
                    M = cv2.moments(c)
                    if M["m00"] != 0:
                        cx = int(M["m10"] / M["m00"])
                        cy = int(M["m01"] / M["m00"])
                        centroids.append((cx, cy))

                if len(centroids) > 1:
                    dists = []
                    for i in range(len(centroids)):
                        for j in range(i + 1, len(centroids)):
                            dx = centroids[i][0] - centroids[j][0]
                            dy = centroids[i][1] - centroids[j][1]
                            dists.append(float(np.sqrt(dx * dx + dy * dy)))
                    features["avg_spot_distance"] = float(np.mean(dists)) if dists else 0.0
                    features["spot_dispersion"] = float(np.std(dists)) if len(dists) > 1 else 0.0

        except Exception as e:
            logger.error(f"Disease feature extraction error: {str(e)}")

        return features

    # ---------------------------
    # Prediction
    # ---------------------------
    def predict_with_model(self, processed_image):
        """Predict using loaded CNN model."""
        try:
            if self.model is None:
                return None, None

            preds = self.model.predict(processed_image, verbose=0)
            class_idx = int(np.argmax(preds[0]))
            confidence = float(preds[0][class_idx])
            class_name = self.class_names[class_idx]
            return class_name, confidence

        except Exception as e:
            logger.error(f"Model prediction error: {str(e)}")
            return None, None

    def predict_with_features(self, features, image_dimensions):
        """Predict using handcrafted features (fallback)."""
        try:
            h = int(image_dimensions.get("height", 0))
            w = int(image_dimensions.get("width", 0))
            aspect_ratio = (w / h) if h > 0 else 0.0

            # check rice leaf
            if not self._is_rice_leaf(features, aspect_ratio):
                return "not_rice_leaf", 0.85

            disease_coverage = float(features.get("disease_coverage", 0.0))
            num_spots = int(features.get("num_spots", 0))
            avg_spot_area = float(features.get("avg_spot_area", 0.0))

            # tuned thresholds (your original severe threshold was too high for coverage)
            # Most real lesions won't cover 30% of full image; use lower thresholds.
            if disease_coverage > 0.05 or (num_spots > 8 and avg_spot_area > 200):
                disease_type = "severe_blast"
                confidence = min(
                    0.95,
                    0.65 + disease_coverage * 3.0 + min(num_spots / 40.0, 0.2) + min(avg_spot_area / 1500.0, 0.2),
                )
            else:
                disease_type = "healthy"
                confidence = max(0.70, 0.92 - min(disease_coverage * 4.0, 0.35))

            return disease_type, float(confidence)

        except Exception as e:
            logger.error(f"Feature-based prediction error: {str(e)}")
            return "not_rice_leaf", 0.7

    def _is_rice_leaf(self, features, aspect_ratio):
        """
        Rice leaves are usually long and narrow:
        aspect_ratio often > 2.0 (depends on cropping).
        """
        try:
            # If it's too "square", likely not a rice leaf
            if aspect_ratio < 1.6:
                return False

            g_mean = float(features.get("g_mean", 0))
            r_mean = float(features.get("r_mean", 0))
            b_mean = float(features.get("b_mean", 0))

            # Green should generally be strongest for rice leaf
            if g_mean < r_mean or g_mean < b_mean:
                return False

            homogeneity = float(features.get("homogeneity", 0))
            contrast = float(features.get("contrast", 0))

            # Reject extremely uniform or extremely low texture
            if homogeneity > 0.98:
                return False
            if contrast < 1.0:
                return False

            return True

        except Exception as e:
            logger.error(f"Rice leaf check error: {str(e)}")
            return True  # avoid false negatives

    # ---------------------------
    # Main detect()
    # ---------------------------
    def detect(self, image_bgr, image_dimensions):
        """Main detection function."""
        try:
            features = self.extract_features(image_bgr)

            processed = self.preprocess_image(image_bgr)
            model_prediction = None
            model_confidence = None

            if processed is not None:
                model_prediction, model_confidence = self.predict_with_model(processed)

            if model_prediction is not None and model_confidence is not None and model_confidence > 0.60:
                disease_type = model_prediction
                confidence = float(model_confidence)
                method = "cnn_model"
            else:
                disease_type, confidence = self.predict_with_features(features, image_dimensions)
                method = "feature_based"

            disease_data = self.disease_info.get(disease_type, self.disease_info["not_rice_leaf"])
            confidence = self._adjust_confidence(confidence, image_dimensions, features)

            result = {
                "disease_key": disease_type,  # healthy | severe_blast | not_rice_leaf
                "disease_name": disease_data["name"],  # UI-friendly name e.g. "Rice Blast"
                "confidence": round(float(confidence), 4),
                "description": disease_data["description"],
                "symptoms": disease_data["symptoms"],
                "recommendations": disease_data["recommendations"],
                "treatment": disease_data["treatment"],
                "severity": disease_data["severity"],
                "risk_level": disease_data["risk_level"],
                "color": disease_data["color"],
                "icon": disease_data["icon"],
                "features_detected": list(features.keys())[:10],
                "feature_count": int(len(features)),
                "image_dimensions": image_dimensions,
                "detection_method": method,
                "timestamp": datetime.now().isoformat(),
            }

            result.update(self._calculate_quantitative_metrics(features, disease_type))
            return result

        except Exception as e:
            logger.error(f"Detection error: {str(e)}")

            # Safe return
            fallback = dict(self.disease_info["not_rice_leaf"])
            return {
                "disease_key": "not_rice_leaf",
                "disease_name": fallback["name"],
                "confidence": 0.7,
                "description": fallback["description"],
                "symptoms": fallback["symptoms"],
                "recommendations": fallback["recommendations"],
                "treatment": fallback["treatment"],
                "severity": fallback["severity"],
                "risk_level": fallback["risk_level"],
                "color": fallback["color"],
                "icon": fallback["icon"],
                "features_detected": [],
                "feature_count": 0,
                "image_dimensions": image_dimensions,
                "detection_method": "error_fallback",
                "timestamp": datetime.now().isoformat(),
            }

    def _adjust_confidence(self, confidence, image_dimensions, features):
        """Adjust confidence based on image quality."""
        try:
            conf = float(confidence)

            w = int(image_dimensions.get("width", 0))
            h = int(image_dimensions.get("height", 0))
            megapixels = (w * h) / 1_000_000.0 if w > 0 and h > 0 else 0.0

            if megapixels > 2.0:
                conf *= 1.05
            elif megapixels < 0.5:
                conf *= 0.85

            # If image too uniform: reduce (often background / blur)
            homogeneity = float(features.get("homogeneity", 0))
            if homogeneity > 0.98:
                conf *= 0.90

            return float(max(0.50, min(0.99, conf)))
        except Exception as e:
            logger.error(f"Confidence adjustment error: {str(e)}")
            return float(confidence)

    def _calculate_quantitative_metrics(self, features, disease_type):
        """Add metrics for UI."""
        metrics = {}
        try:
            disease_coverage = float(features.get("disease_coverage", 0.0))
            num_spots = int(features.get("num_spots", 0))
            avg_spot_area = float(features.get("avg_spot_area", 0.0))

            metrics["disease_coverage_percentage"] = round(disease_coverage * 100.0, 2)
            metrics["spot_count"] = num_spots
            metrics["average_spot_size_px"] = round(avg_spot_area, 2)

            severity_index = (
                disease_coverage * 0.6
                + min(num_spots / 40.0, 0.25)
                + min(avg_spot_area / 1500.0, 0.15)
            )
            metrics["severity_index"] = round(float(severity_index), 3)

            if disease_type == "severe_blast":
                risk_score = min(100.0, severity_index * 220.0)
            elif disease_type == "healthy":
                risk_score = max(0.0, 100.0 - severity_index * 260.0)
            else:
                risk_score = 50.0

            metrics["risk_score"] = round(float(risk_score), 1)

        except Exception as e:
            logger.error(f"Metrics calculation error: {str(e)}")

        return metrics

    def get_supported_diseases(self):
        return list(self.disease_info.keys())

    def get_disease_details(self, disease_key):
        return self.disease_info.get(disease_key, self.disease_info["not_rice_leaf"])

if __name__ == "__main__":
    import argparse
    import json

    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True, help="Path to image file")
    parser.add_argument("--model", default=None, help="Optional keras model path (.h5 or SavedModel folder)")
    args = parser.parse_args()

    img = cv2.imread(args.image)
    if img is None:
        raise FileNotFoundError(f"Cannot read image: {args.image}")

    dims = {"width": int(img.shape[1]), "height": int(img.shape[0])}

    detector = RiceBlastDetector(model_path=args.model)
    detector.load_model()

    result = detector.detect(img, dims)
    print(json.dumps(result, indent=2))

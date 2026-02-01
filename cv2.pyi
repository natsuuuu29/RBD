import argparse
import json
from dataclasses import dataclass, asdict
from typing import Optional, Tuple, List

import numpy as np


import cv2


@dataclass
class DetectionResult:
    label: str                 
    lesion_area_px: int
    leaf_area_px: int
    contour_count: int
    notes: List[str]
    output_image: Optional[str] = None


def read_image(path: str) -> np.ndarray:
    img = cv2.imread(path, cv2.IMREAD_COLOR)
    if img is None:
        raise FileNotFoundError(f"Cannot read image: {path}")
    return img


def resize_safe(img: np.ndarray, max_side: int = 1024) -> np.ndarray:
    h, w = img.shape[:2]
    m = max(h, w)
    if m <= max_side:
        return img
    scale = max_side / float(m)
    nh, nw = int(h * scale), int(w * scale)
    return cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA)


def enhance_image(img_bgr: np.ndarray) -> np.ndarray:

    den = cv2.fastNlMeansDenoisingColored(img_bgr, None, h=6, hColor=6, templateWindowSize=7, searchWindowSize=21)

    lab = cv2.cvtColor(den, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)

    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    l2 = clahe.apply(l)

    lab2 = cv2.merge([l2, a, b])
    out = cv2.cvtColor(lab2, cv2.COLOR_LAB2BGR)
    return out

def get_leaf_mask(img_bgr: np.ndarray) -> np.ndarray:
    """
    Rough leaf segmentation: detect green-ish pixels in HSV.
    Works for many field photos; adjust thresholds if needed.
    """
    hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)

    lower_green = (25, 30, 30)
    upper_green = (95, 255, 255)

    leaf = cv2.inRange(hsv, lower_green, upper_green)

    kernel = np.ones((5, 5), np.uint8)
    leaf = cv2.morphologyEx(leaf, cv2.MORPH_OPEN, kernel, iterations=1)
    leaf = cv2.morphologyEx(leaf, cv2.MORPH_CLOSE, kernel, iterations=2)

    return leaf

def get_lesion_mask(img_bgr: np.ndarray, leaf_mask: np.ndarray) -> np.ndarray:
    """
    Rice blast lesions often appear:
    - gray center / whitish
    - brown/reddish borders
    We'll combine two masks:
    1) brown/reddish areas in HSV
    2) dark/low-L areas in LAB
    Then restrict inside leaf_mask.
    """
    hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)

    lower_brown1 = (5, 40, 30)
    upper_brown1 = (25, 255, 255)
    brown = cv2.inRange(hsv, lower_brown1, upper_brown1)

    lower_gray = (0, 0, 40)
    upper_gray = (180, 60, 180)
    grayish = cv2.inRange(hsv, lower_gray, upper_gray)

    lab = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2LAB)
    L, A, B = cv2.split(lab)
    dark = cv2.inRange(L, 0, 140)

    lesion = cv2.bitwise_or(brown, grayish)
    lesion = cv2.bitwise_or(lesion, dark)

    lesion = cv2.bitwise_or(lesion, lesion, mask=leaf_mask)

    kernel = np.ones((3, 3), np.uint8)
    lesion = cv2.morphologyEx(lesion, cv2.MORPH_OPEN, kernel, iterations=1)
    lesion = cv2.morphologyEx(lesion, cv2.MORPH_CLOSE, kernel, iterations=2)

    return lesion

def filter_lesion_contours(lesion_mask: np.ndarray, min_area: int = 50) -> Tuple[List[np.ndarray], np.ndarray]:
    cnts, _hier = cv2.findContours(lesion_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    kept = []
    cleaned = np.zeros_like(lesion_mask)

    for c in cnts:
        area = int(cv2.contourArea(c))
        if area >= min_area:
            kept.append(c)

    if kept:
        cv2.drawContours(cleaned, kept, -1, 255, thickness=cv2.FILLED)

    return kept, cleaned


def compute_confidence(lesion_percent: float, contour_count: int, leaf_area_px: int) -> int:
    """
    Heuristic confidence:
    - higher lesion% => higher confidence for riceBlast
    - very tiny leaf area => reduce confidence
    - too few contours with tiny lesion% => reduce
    """
    conf = 80

    if leaf_area_px < 6000:
        conf -= 20

    if lesion_percent < 0.5:
        conf = 90  
    elif lesion_percent < 1.5:
        conf = 78
    elif lesion_percent < 4.0:
        conf = 82
    elif lesion_percent < 8.0:
        conf = 88
    else:
        conf = 92

    if contour_count == 0 and lesion_percent > 1.0:
        conf -= 15

    return max(60, min(99, int(conf)))


def classify(lesion_percent: float) -> str:
    """
    Simple decision boundary (tunable):
    - lesion% >= 1.5 => riceBlast
    """
    return "riceBlast" if lesion_percent >= 1.5 else "healthy"

def detect_rice_blast(image_path: str, save_annotated: Optional[str] = None) -> DetectionResult:
    img = read_image(image_path)
    img = resize_safe(img, max_side=1100)
    enh = enhance_image(img)

    leaf_mask = get_leaf_mask(enh)
    leaf_area = int(cv2.countNonZero(leaf_mask))
    notes: List[str] = []

    if leaf_area == 0:
        leaf_mask = np.ones(enh.shape[:2], dtype=np.uint8) * 255
        leaf_area = int(leaf_mask.size)
        notes.append("Leaf mask failed; using full image as ROI.")

    lesion_mask = get_lesion_mask(enh, leaf_mask)
    contours, lesion_clean = filter_lesion_contours(lesion_mask, min_area=60)

    lesion_area = int(cv2.countNonZero(lesion_clean))
    lesion_percent = (lesion_area / max(1, leaf_area)) * 100.0

    label = classify(lesion_percent)
    confidence = compute_confidence(lesion_percent, len(contours), leaf_area)

    out_img = img.copy()
    overlay = out_img.copy()

    if contours:
        cv2.drawContours(overlay, contours, -1, (0, 0, 255), thickness=2)

    out_img = cv2.addWeighted(out_img, 0.85, overlay, 0.15, 0)

    title = "Rice Blast" if label == "riceBlast" else "Healthy"
    txt = f"{title} | Confidence: {confidence}% | Lesion: {lesion_percent:.2f}%"
    cv2.putText(out_img, txt, (16, 32), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (20, 20, 20), 3, cv2.LINE_AA)
    cv2.putText(out_img, txt, (16, 32), cv2.FONT_HERSHEY_SIMPLEX, 0.75, (255, 255, 255), 1, cv2.LINE_AA)

    if save_annotated:
        cv2.imwrite(save_annotated, out_img)
        out_path = save_annotated

    return DetectionResult(
        label=label,
        confidence=int(confidence),
        lesion_percent=float(round(lesion_percent, 4)),
        lesion_area_px=int(lesion_area),
        leaf_area_px=int(leaf_area),
        contour_count=int(len(contours)),
        notes=notes,
        output_image=out_path
    )


def compare_two_images(img1: str, img2: str) -> dict:
    r1 = detect_rice_blast(img1, save_annotated=None)
    r2 = detect_rice_blast(img2, save_annotated=None)

    delta = r2.lesion_percent - r1.lesion_percent

    return {
        "image1": asdict(r1),
        "image2": asdict(r2),
        "lesion_percent_change": round(delta, 4),
        "progression": "worse" if delta > 0.5 else ("improved" if delta < -0.5 else "similar")
    }

def main():
    parser = argparse.ArgumentParser(description="Rice Blast detector (OpenCV heuristic).")
    parser.add_argument("--image", type=str, help="Path to an image to analyze.")
    parser.add_argument("--save", type=str, default=None, help="Optional output path to save annotated image.")
    parser.add_argument("--compare", nargs=2, metavar=("IMG1", "IMG2"), help="Compare two images (progression).")

    args = parser.parse_args()

    if args.compare:
        res = compare_two_images(args.compare[0], args.compare[1])
        print(json.dumps(res, indent=2))
        return

    if not args.image:
        parser.print_help()
        return

    result = detect_rice_blast(args.image, save_annotated=args.save)
    print(json.dumps(asdict(result), indent=2))


if __name__ == "__main__":
    main()

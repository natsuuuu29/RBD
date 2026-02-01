import cv2
import numpy as np
import tensorflow as tf
from tensorflow import keras
from sklearn.preprocessing import LabelEncoder
import joblib
import pickle
from datetime import datetime
import logging
import warnings
warnings.filterwarnings('ignore')

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

class RiceBlastDetector:
    """Advanced Rice Blast Disease Detector using CNN"""
    
    def __init__(self, model_path=None):
        self.model_path = model_path
        self.model = None
        self.class_names = ['healthy', 'severe_blast', 'not_rice_leaf']
        self.label_encoder = LabelEncoder()
        self.label_encoder.fit(self.class_names)
        
        self.disease_info = {
            'healthy': {
                'name': 'Healthy Rice Leaf',
                'description': 'Leaf appears healthy with no visible disease symptoms.',
                'symptoms': [
                    'Uniform green coloration',
                    'No visible spots or lesions',
                    'Smooth leaf surface',
                    'Proper leaf structure',
                    'No fungal growth'
                ],
                'recommendations': [
                    'Continue regular monitoring',
                    'Maintain optimal irrigation',
                    'Apply preventive fungicides',
                    'Ensure balanced fertilization',
                    'Monitor weather conditions'
                ],
                'treatment': 'No treatment required. Maintain preventive care.',
                'severity': 'None',
                'risk_level': 'Low',
                'confidence_threshold': 0.85,
                'color': '#27ae60',
                'icon': 'fa-check-circle'
            },
            'severe_blast': {
                'name': 'Severe Rice Blast Infection',
                'description': 'Severe infection caused by Magnaporthe oryzae with significant damage.',
                'symptoms': [
                    'Large diamond-shaped lesions (>5mm)',
                    'Gray centers with reddish-brown margins',
                    'Lesions coalescing into necrotic areas',
                    'Severe wilting and drying',
                    'Visible white fungal growth'
                ],
                'recommendations': [
                    'Immediate fungicide application (Isoprothiolane 40% EC)',
                    'Isolate infected field sections',
                    'Consider early harvest if >50% infection',
                    'Destroy infected plant debris by burning',
                    'Implement field quarantine'
                ],
                'treatment': 'Urgent chemical treatment required. Consider crop insurance if loss > 40%.',
                'severity': 'High',
                'risk_level': 'Critical',
                'confidence_threshold': 0.75,
                'color': '#e74c3c',
                'icon': 'fa-skull-crossbones'
            },
            'not_rice_leaf': {
                'name': 'Not a Rice Leaf',
                'description': 'Image does not appear to be a rice leaf.',
                'symptoms': [
                    'Incorrect leaf shape or venation',
                    'Wrong color palette',
                    'May be different crop type',
                    'Non-plant image',
                    'Poor image quality'
                ],
                'recommendations': [
                    'Upload clear rice leaf images',
                    'Ensure proper lighting and focus',
                    'Capture entire leaf surface',
                    'Avoid images with multiple objects',
                    'Check image quality before upload'
                ],
                'treatment': 'Please upload a proper rice leaf image for accurate diagnosis.',
                'severity': 'Unknown',
                'risk_level': 'N/A',
                'confidence_threshold': 0.65,
                'color': '#3498db',
                'icon': 'fa-question-circle'
            }
        }
        
        self.feature_params = {
            'histogram_bins': 256,
            'texture_window': 5,
            'color_spaces': ['RGB', 'HSV', 'LAB'],
            'min_contour_area': 100,
            'max_contour_area': 50000
        }
        
    def load_model(self):
        """Load pre-trained CNN model"""
        try:
            if self.model_path and tf.io.gfile.exists(self.model_path):
                logger.info(f"Loading model from {self.model_path}")
                self.model = keras.models.load_model(self.model_path)
                logger.info("Model loaded successfully")
            else:
                logger.warning("Model file not found. Using simulated detection.")
                self.model = None
                
        except Exception as e:
            logger.error(f"Error loading model: {str(e)}")
            self.model = None
            
    def check_model_status(self):
        """Check if model is loaded and ready"""
        return self.model is not None
    
    def preprocess_image(self, image, target_size=(224, 224)):
        """Preprocess image for model input"""
        try:

            resized = cv2.resize(image, target_size)
            
            normalized = resized.astype('float32') / 255.0
            
            if len(normalized.shape) == 3:
                processed = np.expand_dims(normalized, axis=0)
            else:

                if len(normalized.shape) == 2:
                    normalized = cv2.cvtColor(normalized, cv2.COLOR_GRAY2RGB)
                    processed = np.expand_dims(normalized, axis=0)
                else:
                    raise ValueError("Unsupported image format")
                    
            return processed
            
        except Exception as e:
            logger.error(f"Preprocessing error: {str(e)}")
            return None
    
    def extract_features(self, image):
        """Extract handcrafted features from image"""
        features = {}
        
        try:

            for color_space in self.feature_params['color_spaces']:
                if color_space == 'RGB':
                    hist = self._calculate_histogram(image)
                elif color_space == 'HSV':
                    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
                    hist = self._calculate_histogram(hsv)
                elif color_space == 'LAB':
                    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
                    hist = self._calculate_histogram(lab)
                    
                features[f'hist_{color_space.lower()}'] = hist
            
            texture_features = self._extract_texture_features(image)
            features.update(texture_features)
            
            shape_features = self._extract_shape_features(image)
            features.update(shape_features)
            
            color_stats = self._extract_color_statistics(image)
            features.update(color_stats)
            
            disease_features = self._extract_disease_features(image)
            features.update(disease_features)
            
        except Exception as e:
            logger.error(f"Feature extraction error: {str(e)}")
            
        return features
    
    def _calculate_histogram(self, image, bins=256):
        """Calculate color histogram"""
        hist = []
        for i in range(image.shape[2]):
            channel_hist = cv2.calcHist([image], [i], None, [bins], [0, 256])
            cv2.normalize(channel_hist, channel_hist)
            hist.extend(channel_hist.flatten())
        return hist
    
    def _extract_texture_features(self, image):
        """Extract texture features using GLCM"""
        features = {}
        try:
            gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
            
            glcm = self._calculate_glcm(gray)
            
            features['contrast'] = np.sum((np.arange(glcm.shape[0])[:, None] - np.arange(glcm.shape[1])) ** 2 * glcm)
            features['dissimilarity'] = np.sum(np.abs(np.arange(glcm.shape[0])[:, None] - np.arange(glcm.shape[1])) * glcm)
            features['homogeneity'] = np.sum(glcm / (1 + (np.arange(glcm.shape[0])[:, None] - np.arange(glcm.shape[1])) ** 2))
            features['energy'] = np.sum(glcm ** 2)
            features['correlation'] = self._calculate_correlation(glcm)
            
        except Exception as e:
            logger.error(f"Texture extraction error: {str(e)}")
            
        return features
    
    def _calculate_glcm(self, gray, distances=[1], angles=[0]):
        """Calculate Gray-Level Co-occurrence Matrix"""
        from skimage.feature import graycomatrix
        
        try:
            glcm = graycomatrix(
                gray,
                distances=distances,
                angles=angles,
                levels=256,
                symmetric=True,
                normed=True
            )
            return glcm[:, :, 0, 0]
        except:
            return np.zeros((256, 256))
    
    def _calculate_correlation(self, glcm):
        """Calculate correlation from GLCM"""
        try:
            i = np.arange(glcm.shape[0])
            j = np.arange(glcm.shape[1])
            ii, jj = np.meshgrid(i, j, indexing='ij')
            
            mean_i = np.sum(ii * glcm)
            mean_j = np.sum(jj * glcm)
            std_i = np.sqrt(np.sum((ii - mean_i) ** 2 * glcm))
            std_j = np.sqrt(np.sum((jj - mean_j) ** 2 * glcm))
            
            if std_i * std_j > 0:
                correlation = np.sum((ii - mean_i) * (jj - mean_j) * glcm) / (std_i * std_j)
                return correlation
            else:
                return 0
        except:
            return 0
    
    def _extract_shape_features(self, image):
        """Extract shape and contour features"""
        features = {}
        try:

            gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
            
            _, thresh = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
            
            contours, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            
            if contours:

                largest_contour = max(contours, key=cv2.contourArea)
                area = cv2.contourArea(largest_contour)
                
                if (area > self.feature_params['min_contour_area'] and 
                    area < self.feature_params['max_contour_area']):
                    
                    perimeter = cv2.arcLength(largest_contour, True)
                    features['contour_area'] = area
                    features['contour_perimeter'] = perimeter
                    
                    if perimeter > 0:
                        features['circularity'] = (4 * np.pi * area) / (perimeter ** 2)
                    else:
                        features['circularity'] = 0
                    
                    x, y, w, h = cv2.boundingRect(largest_contour)
                    features['aspect_ratio'] = w / h if h > 0 else 0
                    features['extent'] = area / (w * h) if w * h > 0 else 0
                    moments = cv2.moments(largest_contour)
                    hu_moments = cv2.HuMoments(moments).flatten()
                    for i, hu in enumerate(hu_moments):
                        features[f'hu_moment_{i}'] = -1 * np.sign(hu) * np.log10(np.abs(hu))
            
        except Exception as e:
            logger.error(f"Shape extraction error: {str(e)}")
            
        return features
    
    def _extract_color_statistics(self, image):
        """Extract color statistics"""
        features = {}
        try:
            hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
            lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)

            for i, (channel_name, channel) in enumerate([('b', image[:,:,0]), 
                                                        ('g', image[:,:,1]), 
                                                        ('r', image[:,:,2]),
                                                        ('h', hsv[:,:,0]),
                                                        ('s', hsv[:,:,1]),
                                                        ('v', hsv[:,:,2]),
                                                        ('l', lab[:,:,0]),
                                                        ('a', lab[:,:,1]),
                                                        ('b_lab', lab[:,:,2])]):
                features[f'{channel_name}_mean'] = np.mean(channel)
                features[f'{channel_name}_std'] = np.std(channel)
                features[f'{channel_name}_skew'] = self._calculate_skewness(channel)
                features[f'{channel_name}_kurtosis'] = self._calculate_kurtosis(channel)
                
        except Exception as e:
            logger.error(f"Color statistics error: {str(e)}")
            
        return features
    
    def _calculate_skewness(self, data):
        """Calculate skewness of data"""
        n = len(data)
        if n < 2:
            return 0
        
        mean = np.mean(data)
        std = np.std(data)
        if std == 0:
            return 0
            
        skew = np.sum((data - mean) ** 3) / (n * std ** 3)
        return skew
    
    def _calculate_kurtosis(self, data):
        """Calculate kurtosis of data"""
        n = len(data)
        if n < 2:
            return 0
        
        mean = np.mean(data)
        std = np.std(data)
        if std == 0:
            return 0
            
        kurt = np.sum((data - mean) ** 4) / (n * std ** 4) - 3
        return kurt
    
    def _extract_disease_features(self, image):
        """Extract disease-specific features"""
        features = {}
        try:
            hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
            
            lower_brown = np.array([10, 50, 20])
            upper_brown = np.array([30, 255, 200])
            
            lower_yellow = np.array([20, 100, 100])
            upper_yellow = np.array([40, 255, 255])
            
            mask_brown = cv2.inRange(hsv, lower_brown, upper_brown)
            mask_yellow = cv2.inRange(hsv, lower_yellow, upper_yellow)
            
            disease_mask = cv2.bitwise_or(mask_brown, mask_yellow)
            
            total_pixels = image.shape[0] * image.shape[1]
            disease_pixels = cv2.countNonZero(disease_mask)
            
            features['disease_coverage'] = disease_pixels / total_pixels if total_pixels > 0 else 0
            
            contours, _ = cv2.findContours(disease_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            
            if contours:
                areas = [cv2.contourArea(c) for c in contours]
                features['num_spots'] = len(contours)
                features['avg_spot_area'] = np.mean(areas) if areas else 0
                features['max_spot_area'] = np.max(areas) if areas else 0
                features['spot_size_variance'] = np.var(areas) if len(areas) > 1 else 0
                
                if len(contours) > 1:
                    centroids = []
                    for c in contours:
                        M = cv2.moments(c)
                        if M['m00'] != 0:
                            cx = int(M['m10'] / M['m00'])
                            cy = int(M['m01'] / M['m00'])
                            centroids.append((cx, cy))
                    
                    if len(centroids) > 1:
                        distances = []
                        for i in range(len(centroids)):
                            for j in range(i+1, len(centroids)):
                                dist = np.sqrt((centroids[i][0] - centroids[j][0])**2 + 
                                              (centroids[i][1] - centroids[j][1])**2)
                                distances.append(dist)
                        
                        features['avg_spot_distance'] = np.mean(distances) if distances else 0
                        features['spot_dispersion'] = np.std(distances) if len(distances) > 1 else 0
            
        except Exception as e:
            logger.error(f"Disease feature extraction error: {str(e)}")
            
        return features
    
    def predict_with_model(self, processed_image):
        """Predict using loaded CNN model"""
        try:
            if self.model is not None:
                predictions = self.model.predict(processed_image, verbose=0)
                class_idx = np.argmax(predictions[0])
                confidence = float(predictions[0][class_idx])
                class_name = self.class_names[class_idx]
                return class_name, confidence
            else:
                return None, None
                
        except Exception as e:
            logger.error(f"Model prediction error: {str(e)}")
            return None, None
    
    def predict_with_features(self, features, image_dimensions):
        """Predict using handcrafted features (fallback method)"""
        try:
            height, width = image_dimensions['height'], image_dimensions['width']
            aspect_ratio = width / height if height > 0 else 0
            is_rice_leaf = self._is_rice_leaf(features, aspect_ratio)
            
            if not is_rice_leaf:
                return 'not_rice_leaf', 0.85
            disease_coverage = features.get('disease_coverage', 0)
            num_spots = features.get('num_spots', 0)
            avg_spot_area = features.get('avg_spot_area', 0)
    
            if disease_coverage > 0.3 or (num_spots > 10 and avg_spot_area > 500):
                disease_type = 'severe_blast'

                confidence = min(0.95, 0.7 + disease_coverage * 0.5 + 
                               min(num_spots / 50, 0.2) + 
                               min(avg_spot_area / 1000, 0.2))
            else:
                disease_type = 'healthy'
              
                confidence = 0.9 - min(disease_coverage * 2, 0.3)
            
            return disease_type, confidence
            
        except Exception as e:
            logger.error(f"Feature-based prediction error: {str(e)}")
            return 'not_rice_leaf', 0.7
    
    def _is_rice_leaf(self, features, aspect_ratio):
        """Check if image appears to be a rice leaf"""
        try:
 
            if aspect_ratio < 1.5 and aspect_ratio > 0.67:  
                return False
            
            g_mean = features.get('g_mean', 0)
            r_mean = features.get('r_mean', 0)
            b_mean = features.get('b_mean', 0)
            
            if g_mean < r_mean or g_mean < b_mean:
                return False
            
            homogeneity = features.get('homogeneity', 0)
            contrast = features.get('contrast', 0)
            
            if homogeneity > 0.9 or contrast < 5:
                return False
            
            return True
            
        except Exception as e:
            logger.error(f"Rice leaf check error: {str(e)}")
            return True  
    
    def detect(self, image, image_dimensions):
        """Main detection function"""
        try:
            features = self.extract_features(image)
            
            processed_image = self.preprocess_image(image)
            if processed_image is not None:
                model_prediction, model_confidence = self.predict_with_model(processed_image)
                
                if model_prediction and model_confidence > 0.6:
                    disease_type = model_prediction
                    confidence = model_confidence
                else:

                    disease_type, confidence = self.predict_with_features(features, image_dimensions)
            else:

                disease_type, confidence = self.predict_with_features(features, image_dimensions)
            
            disease_data = self.disease_info.get(disease_type, self.disease_info['not_rice_leaf'])
            
            confidence = self._adjust_confidence(confidence, image_dimensions, features)
            
            result = {
                'disease_key': disease_type,
                'disease_name': disease_data['name'],
                'confidence': round(float(confidence), 4),
                'description': disease_data['description'],
                'symptoms': disease_data['symptoms'],
                'recommendations': disease_data['recommendations'],
                'treatment': disease_data['treatment'],
                'severity': disease_data['severity'],
                'risk_level': disease_data['risk_level'],
                'color': disease_data['color'],
                'icon': disease_data['icon'],
                'features_detected': list(features.keys())[:10],  
                'feature_count': len(features),
                'image_dimensions': image_dimensions,
                'detection_method': 'cnn_model' if model_prediction else 'feature_based',
                'timestamp': datetime.now().isoformat()
            }
            
            result.update(self._calculate_quantitative_metrics(features, disease_type))
            
            return result
            
        except Exception as e:
            logger.error(f"Detection error: {str(e)}")

            return self.disease_info['not_rice_leaf'].copy()
    
    def _adjust_confidence(self, confidence, image_dimensions, features):
        """Adjust confidence based on image quality and features"""
        try:
            adjusted_confidence = confidence
            
            megapixels = (image_dimensions['width'] * image_dimensions['height']) / 1000000
            if megapixels > 2:
                adjusted_confidence *= 1.1  
            elif megapixels < 0.5:
                adjusted_confidence *= 0.8  
            
            if 'homogeneity' in features and features['homogeneity'] > 0.95:
                adjusted_confidence *= 0.9
            
            adjusted_confidence = max(0.5, min(0.99, adjusted_confidence))
            
            return adjusted_confidence
            
        except Exception as e:
            logger.error(f"Confidence adjustment error: {str(e)}")
            return confidence
    
    def _calculate_quantitative_metrics(self, features, disease_type):
        """Calculate quantitative metrics for the analysis"""
        metrics = {}
        
        try:

            disease_coverage = features.get('disease_coverage', 0)
            metrics['disease_coverage_percentage'] = round(disease_coverage * 100, 2)
            
            num_spots = features.get('num_spots', 0)
            metrics['spot_count'] = num_spots
            
            avg_spot_area = features.get('avg_spot_area', 0)
            metrics['average_spot_size_px'] = round(avg_spot_area, 2)
            
            severity_index = (disease_coverage * 0.5 + 
                            min(num_spots / 50, 0.3) + 
                            min(avg_spot_area / 1000, 0.2))
            metrics['severity_index'] = round(severity_index, 3)
            
            if disease_type == 'severe_blast':
                risk_score = min(100, severity_index * 150)
            elif disease_type == 'healthy':
                risk_score = max(0, 100 - severity_index * 200)
            else:
                risk_score = 50
                
            metrics['risk_score'] = round(risk_score, 1)
            
        except Exception as e:
            logger.error(f"Metrics calculation error: {str(e)}")
            
        return metrics
    
    def get_supported_diseases(self):
        """Get list of supported diseases"""
        return list(self.disease_info.keys())
    
    def get_disease_details(self, disease_key):
        """Get detailed information about a specific disease"""
        return self.disease_info.get(disease_key, self.disease_info['not_rice_leaf'])